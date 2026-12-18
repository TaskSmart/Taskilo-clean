// Offline executable fixture. Tests prepend an absolute Node shebang.
const { spawn } = require("node:child_process");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const runtime = path.basename(process.argv[1]).startsWith("claude") ? "claude" : "codex";
const args = process.argv.slice(2);
const session = "550e8400-e29b-41d4-a716-446655440000";
const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

function runCodexAppServer() {
  let activePrompt = "";
  let pendingApproval = null;
  let resumed = false;
  const complete = (prompt) => {
    process.stderr.write("diagnostic api_key=fake-secret-value\n");
    send({
      method: "item/completed",
      params: {
        item: {
          id: "message-1",
          type: "agentMessage",
          text: JSON.stringify({
            prompt,
            args,
            resumed,
            leaked: process.env.FIXTURE_SECRET ?? null,
          }),
        },
        threadId: session,
        turnId: "turn-1",
        completedAtMs: Date.now(),
      },
    });
    send({
      method: "turn/completed",
      params: {
        threadId: session,
        turn: { id: "turn-1", status: "completed", items: [], error: null },
      },
    });
  };
  readline.createInterface({ input: process.stdin }).on("line", (line) => {
    const message = JSON.parse(line);
    if (message.method === "initialize") {
      send({ id: message.id, result: { userAgent: "fake" } });
      return;
    }
    if (message.method === "thread/start" || message.method === "thread/resume") {
      resumed = message.method === "thread/resume";
      send({ id: message.id, result: { thread: { id: session } } });
      return;
    }
    if (message.method === "turn/interrupt") {
      send({ id: message.id, result: {} });
      return;
    }
    if (message.method === "turn/start") {
      activePrompt = message.params.input[0].text;
      send({ id: message.id, result: { turn: { id: "turn-1", status: "inProgress" } } });
      if (activePrompt === "silent" || activePrompt === "idle") return;
      if (activePrompt === "flood") {
        for (let i = 0; i < 3000; i++)
          send({
            method: "item/agentMessage/delta",
            params: { itemId: "flood", delta: "x".repeat(1024) },
          });
        return;
      }
      if (activePrompt === "malformed" || activePrompt === "crash") {
        send({
          method: "item/completed",
          params: {
            item: { id: "partial", type: "agentMessage", text: "partial output" },
            threadId: session,
            turnId: "turn-1",
            completedAtMs: Date.now(),
          },
        });
        if (activePrompt === "malformed") return console.log("{broken json");
        return process.exit(7);
      }
      if (activePrompt === "oversized") return process.stdout.write("x".repeat(300_000));
      if (activePrompt === "session_missing") {
        send({
          method: "turn/completed",
          params: {
            threadId: session,
            turn: {
              id: "turn-1",
              status: "failed",
              items: [],
              error: { message: "Session not found" },
            },
          },
        });
        return;
      }
      if (activePrompt === "cancel" || activePrompt === "crash_tree") {
        const child = spawn(
          process.execPath,
          ["-e", "process.on('SIGTERM',()=>{});console.log('ready');setInterval(()=>{},1000)"],
          { stdio: ["ignore", "pipe", "inherit"] },
        );
        child.stdout.once("data", () => {
          writeFileSync(path.join(process.cwd(), "child.pid"), String(child.pid));
          send({
            method: "item/completed",
            params: {
              item: { id: "ready", type: "agentMessage", text: "child ready" },
              threadId: session,
              turnId: "turn-1",
              completedAtMs: Date.now(),
            },
          });
          if (activePrompt === "crash_tree") process.exit(9);
        });
        return;
      }
      if (activePrompt === "approval") {
        send({
          method: "item/started",
          params: {
            item: {
              id: "command-1",
              type: "commandExecution",
              command: "printf approved",
              cwd: process.cwd(),
              status: "inProgress",
            },
            threadId: session,
            turnId: "turn-1",
            startedAtMs: Date.now(),
          },
        });
        pendingApproval = "approval-1";
        send({
          id: pendingApproval,
          method: "item/commandExecution/requestApproval",
          params: {
            itemId: "command-1",
            threadId: session,
            turnId: "turn-1",
            startedAtMs: Date.now(),
            command: "printf approved",
          },
        });
        return;
      }
      complete(activePrompt);
      return;
    }
    if (pendingApproval && message.id === pendingApproval) {
      const allowed = message.result?.decision === "accept";
      send({
        method: "item/completed",
        params: {
          item: {
            id: "command-1",
            type: "commandExecution",
            status: allowed ? "completed" : "declined",
            exitCode: allowed ? 0 : null,
            aggregatedOutput: allowed ? "approved" : "",
          },
          threadId: session,
          turnId: "turn-1",
          completedAtMs: Date.now(),
        },
      });
      pendingApproval = null;
      complete(activePrompt);
    }
  });
}

if (runtime === "codex" && args[0] === "app-server" && !args.includes("--help")) {
  runCodexAppServer();
} else if (args.includes("--version")) {
  console.log(runtime === "codex" ? "codex-cli 0.147.0" : "2.1.291 (Claude Code)");
} else if (args.includes("--help")) {
  console.log(
    "--stdio --strict-config --input-format --output-format --permission-mode --permission-prompts --permission-prompt-tool --restricted --tools --allowedTools --setting-sources --settings --strict-mcp-config --mcp-config --bare --disable-slash-commands --include-partial-messages",
  );
} else if (args[0] === "login" || args[0] === "auth") {
  if (existsSync(path.join(path.dirname(process.argv[1]), "signed-out"))) {
    console.log(runtime === "codex" ? "Not logged in" : JSON.stringify({ loggedIn: false }));
    process.exit(1);
  }
  console.log(runtime === "codex" ? "Logged in using ChatGPT" : JSON.stringify({ loggedIn: true }));
} else {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    input += chunk;
  });
  process.stdin.on("end", () => {
    const prompt = runtime === "claude" ? JSON.parse(input).message.content : input;
    if (prompt === "silent") return setInterval(() => {}, 1000);
    send(
      runtime === "codex"
        ? { type: "thread.started", thread_id: session }
        : { type: "system", subtype: "init", session_id: session },
    );
    if (prompt === "idle") return setInterval(() => {}, 1000);
    if (prompt === "flood") {
      for (let i = 0; i < 3000; i++) send({ type: "unknown.event" });
      return;
    }
    if (prompt === "tool")
      return send(
        runtime === "codex"
          ? { type: "item.started", item: { id: "tool", type: "command_execution" } }
          : {
              type: "assistant",
              session_id: session,
              message: { content: [{ type: "tool_use", id: "tool", name: "Bash" }] },
            },
      );
    if (runtime === "claude" && prompt === "approval") {
      const configPath = args[args.indexOf("--mcp-config") + 1];
      const config = JSON.parse(readFileSync(configPath, "utf8"));
      const definition = config.mcpServers.taskilo_approval;
      const broker = spawn(definition.command, definition.args, {
        env: { ...process.env, ...definition.env },
        stdio: ["pipe", "pipe", "inherit"],
      });
      let brokerOutput = "";
      broker.stdout.setEncoding("utf8");
      broker.stdout.on("data", (chunk) => {
        brokerOutput += chunk;
        let newline = brokerOutput.indexOf("\n");
        while (newline !== -1) {
          const message = JSON.parse(brokerOutput.slice(0, newline));
          brokerOutput = brokerOutput.slice(newline + 1);
          if (message.id === 1)
            broker.stdin.write(
              `${JSON.stringify({
                jsonrpc: "2.0",
                id: 2,
                method: "tools/call",
                params: {
                  name: "approval_prompt",
                  arguments: { tool_name: "Bash", input: { command: "printf approved" } },
                },
              })}\n`,
            );
          if (message.id === 2) {
            const text = message.result?.content?.[0]?.text ?? "";
            send({
              type: "assistant",
              session_id: session,
              message: { content: [{ type: "text", text }] },
            });
            send({
              type: "result",
              session_id: session,
              subtype: "success",
              is_error: false,
              usage: { input_tokens: 1, output_tokens: 1 },
            });
            broker.stdin.end();
          }
          newline = brokerOutput.indexOf("\n");
        }
      });
      broker.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: {} },
        })}\n`,
      );
      return;
    }
    if (prompt === "malformed" || prompt === "crash") {
      send(
        runtime === "codex"
          ? {
              type: "item.completed",
              item: { id: "partial", type: "agent_message", text: "partial output" },
            }
          : {
              type: "assistant",
              session_id: session,
              message: { content: [{ type: "text", text: "partial output" }] },
            },
      );
      if (prompt === "malformed") return console.log("{broken json");
      process.exitCode = 7;
      return;
    }
    if (prompt === "oversized") return process.stdout.write("x".repeat(300_000));
    if (prompt === "session_missing") {
      send(
        runtime === "codex"
          ? { type: "turn.failed", error: { message: "Session not found" } }
          : {
              type: "result",
              session_id: session,
              subtype: "error",
              is_error: true,
              errors: ["Session not found"],
            },
      );
      process.exitCode = 1;
      return;
    }
    if (prompt === "cancel" || prompt === "crash_tree") {
      const child = spawn(
        process.execPath,
        ["-e", "process.on('SIGTERM',()=>{});console.log('ready');setInterval(()=>{},1000)"],
        { stdio: ["ignore", "pipe", "inherit"] },
      );
      child.stdout.once("data", () => {
        writeFileSync(path.join(process.cwd(), "child.pid"), String(child.pid));
        send(
          runtime === "codex"
            ? {
                type: "item.completed",
                item: { id: "ready", type: "agent_message", text: "child ready" },
              }
            : {
                type: "assistant",
                session_id: session,
                message: { id: "ready", content: [{ type: "text", text: "child ready" }] },
              },
        );
        if (prompt === "crash_tree") process.exit(9);
      });
      return setInterval(() => {}, 1000);
    }
    process.stderr.write("diagnostic api_key=fake-secret-value\n");
    const answer = JSON.stringify({ prompt, args, leaked: process.env.FIXTURE_SECRET ?? null });
    if (runtime === "codex") {
      send({
        type: "item.completed",
        item: { id: "message-1", type: "agent_message", text: answer },
      });
      setTimeout(
        () => send({ type: "turn.completed", usage: { input_tokens: 3, output_tokens: 5 } }),
        10,
      );
    } else {
      send({
        type: "stream_event",
        session_id: session,
        event: { type: "content_block_start", index: 0 },
      });
      const delta = `${JSON.stringify({ type: "stream_event", session_id: session, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hello 🌍" } } })}\n`;
      // Split a UTF-8 code point across writes.
      const bytes = Buffer.from(delta);
      const split = bytes.indexOf(Buffer.from("🌍")) + 2;
      process.stdout.write(bytes.subarray(0, split));
      setTimeout(() => {
        process.stdout.write(bytes.subarray(split));
        send({
          type: "assistant",
          session_id: session,
          message: { content: [{ type: "text", text: answer }] },
        });
        send({
          type: "result",
          session_id: session,
          subtype: "success",
          is_error: false,
          usage: { input_tokens: 3, output_tokens: 5 },
        });
      }, 10);
    }
  });
}
