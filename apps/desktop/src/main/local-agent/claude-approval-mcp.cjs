const { randomUUID } = require("node:crypto");
const { readFile, unlink, writeFile } = require("node:fs/promises");
const path = require("node:path");

const directory = process.env.TASKILO_APPROVAL_DIRECTORY;
const token = process.env.TASKILO_APPROVAL_TOKEN;
const toolName = "approval_prompt";
let input = "";

function send(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

async function removeApprovalFile(file) {
  try {
    await unlink(file);
  } catch (error) {
    if (error?.code !== "ENOENT")
      process.stderr.write("Could not remove temporary approval file\n");
  }
}

function decision(argumentsValue) {
  return new Promise((resolve, reject) => {
    if (!path.isAbsolute(directory ?? "") || !token)
      return reject(new Error("Taskilo approval broker is unavailable"));
    const id = randomUUID();
    const requestPath = path.join(directory, `req-${id}.json`);
    const responsePath = path.join(directory, `res-${id}.json`);
    const started = Date.now();
    void writeFile(
      requestPath,
      JSON.stringify({
        token,
        toolName: String(argumentsValue?.tool_name ?? "Tool"),
        input: argumentsValue?.input ?? {},
      }),
      { mode: 0o600, flag: "wx" },
    ).then(() => {
      const poll = async () => {
        if (Date.now() - started > 5 * 60_000 + 5000) {
          await removeApprovalFile(requestPath);
          return reject(new Error("Taskilo approval timed out"));
        }
        try {
          const response = await readFile(responsePath, "utf8");
          await removeApprovalFile(responsePath);
          return resolve(JSON.parse(response));
        } catch (error) {
          if (error?.code !== "ENOENT") return reject(error);
          setTimeout(poll, 50);
        }
      };
      void poll();
    }, reject);
  });
}

async function handle(message) {
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") return;
  if (message.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        protocolVersion:
          typeof message.params?.protocolVersion === "string"
            ? message.params.protocolVersion
            : "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "taskilo-approval", version: "1.0.0" },
      },
    });
    return;
  }
  if (message.method === "tools/list") {
    send({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        tools: [
          {
            name: toolName,
            description: "Ask the signed-in Taskilo user to approve a Claude Code tool call.",
            inputSchema: {
              type: "object",
              properties: { tool_name: { type: "string" }, input: { type: "object" } },
              required: ["tool_name", "input"],
              additionalProperties: false,
            },
          },
        ],
      },
    });
    return;
  }
  if (message.method === "tools/call") {
    try {
      if (message.params?.name !== toolName) throw new Error("Unknown tool");
      const result = await decision(message.params.arguments);
      const payload =
        result?.decision === "allow"
          ? { behavior: "allow", updatedInput: message.params.arguments.input }
          : { behavior: "deny", message: "The Taskilo user denied this action." };
      send({
        jsonrpc: "2.0",
        id: message.id,
        result: { content: [{ type: "text", text: JSON.stringify(payload) }] },
      });
    } catch (error) {
      send({
        jsonrpc: "2.0",
        id: message.id,
        result: {
          isError: true,
          content: [{ type: "text", text: error instanceof Error ? error.message : "Denied" }],
        },
      });
    }
    return;
  }
  if (message.id !== undefined)
    send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
}

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  input += chunk;
  let newline = input.indexOf("\n");
  while (newline !== -1) {
    const line = input.slice(0, newline).trim();
    input = input.slice(newline + 1);
    if (line) {
      try {
        void handle(JSON.parse(line));
      } catch {
        // Malformed peer frames are ignored; Claude will time out the request.
      }
    }
    newline = input.indexOf("\n");
  }
  if (Buffer.byteLength(input) > 256 * 1024) process.exit(2);
});
