import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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
test("bounded page snapshots follow the current scroll position and preserve exact actions", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "browser-snapshot-home-"));
  const profile = await mkdtemp(path.join(os.tmpdir(), "browser-snapshot-profile-"));
  const server = http.createServer((_req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(
      `<title>Snapshot fixture</title><style>body{margin:0}button{display:block;height:40px}#header{position:fixed;top:0;right:0}</style><button id="header">Header</button>${Array.from({ length: 200 }, (_, i) => `<button id="action${i}" onclick="document.getElementById('result').textContent='Selected ${i}'">Action ${i}</button>`).join("")}<p id="result"></p><p id="long"></p>`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No fixture address");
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
    async function command(name: string, args: Record<string, unknown> = {}) {
      const { stdout } = await execute("python3", [helper, name, JSON.stringify(args)], {
        env: { ...process.env, HOME: home, RAKAZO_CDP_PORT: port },
        timeout: 30000,
      });
      return JSON.parse(stdout);
    }
    const page = context.pages()[0]!;
    await page.goto(`http://127.0.0.1:${address.port}`);
    await page.locator("#long").evaluate((el) => {
      el.textContent = 'Quoted " \\ 😀 '.repeat(3000);
    });
    const top = await command("snapshot");
    expect(JSON.stringify(top.tree).length - 2).toBeLessThanOrEqual(10000);
    expect(top.elements.some((el: { name: string }) => el.name === "Action 120")).toBe(false);
    await page.evaluate(() => window.scrollTo(0, 4800));
    const scrolled = await command("snapshot");
    const target = scrolled.elements.find((el: { name: string }) => el.name === "Action 120");
    expect(target).toBeDefined();
    expect(scrolled.elements.some((el: { name: string }) => el.name === "Header")).toBe(false);
    expect(await command("act", { actions: [{ kind: "click", ref: target.ref }] })).toMatchObject({
      ok: true,
      completed: 1,
    });
    await expect(page.locator("#result")).toHaveText("Selected 120");
    const query = await command("snapshot", { query: "Action 0" });
    expect(query.elements.map((el: { name: string }) => el.name)).toEqual(["Action 0"]);
    expect(await command("act", { actions: [{ kind: "click", ref: target.ref }] })).toMatchObject({
      ok: false,
      completed: 0,
      uncertain: false,
    });
    await expect(page.locator("#result")).toHaveText("Selected 120");
    expect((await command("snapshot", { query: "nonexistent" })).tree).toContain(
      '[no controls match "nonexistent"]',
    );
  } finally {
    await context?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(home, { recursive: true, force: true });
    await rm(profile, { recursive: true, force: true });
  }
});
