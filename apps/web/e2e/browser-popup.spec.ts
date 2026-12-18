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
test("foreground popups stop old-reference batches and return the new page", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "browser-popup-home-"));
  const profile = await mkdtemp(path.join(os.tmpdir(), "browser-popup-profile-"));
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(
      req.url === "/popup"
        ? '<title>Popup fixture</title><button id="new" onclick="this.dataset.clicked=1">New action</button>'
        : '<title>Original fixture</title><button onclick="window.open(\'/popup\',\'_blank\')">Open popup</button><button id="old" onclick="this.dataset.clicked=1">Old action</button>',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("No fixture");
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
    await page.goto(`http://127.0.0.1:${addr.port}`);
    const snap = await command("snapshot");
    const ref = (name: string) =>
      snap.elements.find((el: { name: string; ref: string }) => el.name === name).ref;
    const result = await command("act", {
      actions: [
        { kind: "click", ref: ref("Open popup") },
        { kind: "click", ref: ref("Old action") },
      ],
    });
    expect(result, JSON.stringify(result)).toMatchObject({
      ok: false,
      completed: 1,
      uncertain: false,
      title: "Popup fixture",
    });
    expect(result.tree).toContain("New action");
    expect(result.note).toContain("new tab");
    await expect(page.locator("#old")).not.toHaveAttribute("data-clicked", "1");
    expect(context.pages()).toHaveLength(2);
    const next = await command("snapshot");
    expect(next, JSON.stringify(next)).toMatchObject({ ok: true, title: "Popup fixture" });
    const continued = await command("act", {
      actions: [
        {
          kind: "click",
          ref: next.elements.find((el: { name: string }) => el.name === "New action").ref,
        },
      ],
    });
    expect(continued, JSON.stringify(continued)).toMatchObject({ ok: true, completed: 1 });
    const popup = context.pages().find((p) => p.url().endsWith("/popup"))!;
    await expect(popup.locator("#new")).toHaveAttribute("data-clicked", "1");
    await expect(page.locator("#old")).not.toHaveAttribute("data-clicked", "1");
  } finally {
    await context?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(home, { recursive: true, force: true });
    await rm(profile, { recursive: true, force: true });
  }
});
