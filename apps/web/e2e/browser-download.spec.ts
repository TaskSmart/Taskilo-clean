import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { chromium, expect, test } from "@playwright/test";

const execute = promisify(execFile);
const helper = path.resolve(
  import.meta.dirname,
  "../../../infra/sandboxes/computer/rakazo-page-browser",
);

test("owned browser downloads keep authentication, safe names and confirmed action progress", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "browser-download-home-"));
  const profile = await mkdtemp(path.join(os.tmpdir(), "browser-download-profile-"));
  const folder = path.join(home, "bots/b1/Downloads");
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, "report.csv"), "keep existing");
  const contents = "name,value\nfixture,7\n";
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith("/file")) {
      if (!req.headers.cookie?.includes("auth=synthetic")) {
        res.writeHead(403);
        res.end("authentication required");
        return;
      }
      res.writeHead(200, {
        "content-type": "text/csv",
        "content-disposition": 'attachment; filename="report.csv"',
      });
      res.end(contents);
      return;
    }
    res.setHeader("content-type", "text/html");
    res.end(
      '<title>Download fixture</title><a href="/file?token=fake-token" download onclick="document.getElementById(\'old\').hidden=true">Get report</a><button id="old" onclick="this.dataset.clicked=1">Other action</button>',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("No fixture address");
  const base = `http://127.0.0.1:${addr.port}`;
  let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
  try {
    context = await chromium.launchPersistentContext(profile, {
      headless: true,
      args: ["--remote-debugging-port=0"],
    });
    let port = "";
    await expect(async () => {
      port = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]!;
      expect(port).toMatch(/^\d+$/);
    }).toPass({ timeout: 5000 });
    await context.addCookies([{ url: base, name: "auth", value: "synthetic" }]);
    async function command(name: string, args: Record<string, unknown> = {}, limit = "1024") {
      const { stdout } = await execute(
        "python3",
        [helper, name, JSON.stringify({ downloads: "bots/b1/Downloads", ...args })],
        {
          env: {
            ...process.env,
            HOME: home,
            RAKAZO_CDP_PORT: port,
            RAKAZO_BROWSER_UPLOAD_MAX_BYTES: limit,
          },
          timeout: 30000,
        },
      );
      return JSON.parse(stdout);
    }
    const page = context.pages()[0]!;
    await page.goto(base);
    const snap = await command("snapshot");
    expect(snap, JSON.stringify(snap)).toHaveProperty("elements");
    const ref = snap.elements.find((el: { name: string }) => el.name === "Get report").ref;
    const invalid = await command("act", {
      actions: [
        { kind: "click", ref },
        { kind: "click", ref: "e999999" },
      ],
    });
    expect(invalid).toMatchObject({ ok: false, completed: 0, uncertain: false });
    expect(await readdir(folder)).toEqual(["report.csv"]);
    // A real second control can change after preflight while the download completes.
    const fresh = await command("snapshot");
    const control = (name: string) =>
      fresh.elements.find((el: { name: string }) => el.name === name).ref;
    const result = await command("act", {
      actions: [
        { kind: "click", ref: control("Get report") },
        { kind: "click", ref: control("Other action") },
      ],
    });
    expect(result, JSON.stringify(result)).toMatchObject({
      ok: false,
      completed: 1,
      uncertain: false,
      downloads: [
        {
          name: "report (1).csv",
          path: "bots/b1/Downloads/report (1).csv",
          size: Buffer.byteLength(contents),
          type: "text/csv",
        },
      ],
    });
    expect(JSON.stringify(result.downloads)).not.toContain("fake-token");
    expect(await readFile(path.join(folder, "report.csv"), "utf8")).toBe("keep existing");
    expect(await readFile(path.join(folder, "report (1).csv"), "utf8")).toBe(contents);
    await expect(page.locator("#old")).not.toHaveAttribute("data-clicked", "1");
    const navigation = await command("navigate", { url: `${base}/file?token=fake-token` });
    expect(navigation, JSON.stringify(navigation)).toMatchObject({
      ok: true,
      title: "Download fixture",
      downloads: [{ name: "report (2).csv" }],
    });
    expect(page.url()).toBe(`${base}/`);
    expect(await readFile(path.join(folder, "report (2).csv"), "utf8")).toBe(contents);
    const limited = await command("navigate", { url: `${base}/file` }, "4");
    expect(limited.downloads, JSON.stringify(limited)).toEqual([
      expect.objectContaining({ error: expect.any(String) }),
    ]);
    expect((await readdir(folder)).sort()).toEqual([
      "report (1).csv",
      "report (2).csv",
      "report.csv",
    ]);
  } finally {
    await context?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(home, { recursive: true, force: true });
    await rm(profile, { recursive: true, force: true });
  }
});
