import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { chromium, expect, test } from "@playwright/test";

const execute = promisify(execFile);
const helper =
  process.env.TASKILO_BROWSER_HELPER_FIXTURE ??
  path.resolve(import.meta.dirname, "../../../infra/sandboxes/computer/rakazo-page-browser");

test("uploads only confined files to the live owned file input and preflights invalid batches", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "browser-upload-home-"));
  const profile = await mkdtemp(path.join(os.tmpdir(), "browser-upload-profile-"));
  const server = http.createServer((_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(
      '<!doctype html><title>Upload fixture</title><label>Attachment<input id="file" type="file" multiple></label><input id="text" aria-label="Text"><button id="click" onclick="this.dataset.clicked=1">Click</button><script>window.__rakazoPageBrowser={resolve:()=>document.getElementById("text")}</script>',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No fixture address");
  let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
  try {
    await mkdir(path.join(home, "bots/b1"), { recursive: true });
    await mkdir(path.join(home, "bots/b2"), { recursive: true });
    await mkdir(path.join(home, "shared"));
    await writeFile(path.join(home, "bots/b1/report.txt"), "own fixture");
    await writeFile(path.join(home, "shared/public.txt"), "shared fixture");
    await writeFile(path.join(home, "bots/b2/private.txt"), "private fixture");
    await symlink(path.join(home, "bots/b2/private.txt"), path.join(home, "bots/b1/escape.txt"));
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
        env: {
          ...process.env,
          HOME: home,
          RAKAZO_CDP_PORT: port,
          RAKAZO_BROWSER_UPLOAD_MAX_BYTES: "100",
        },
        timeout: 30000,
      });
      return JSON.parse(stdout);
    }
    const page = context.pages()[0]!;
    await page.goto(`http://127.0.0.1:${address.port}`);
    const roots = ["bots/b1", "shared"];
    async function ref(name: string) {
      const snap = await command("snapshot");
      return snap.elements.find((el: { name: string; ref: string }) => el.name === name).ref;
    }
    expect(
      await command("act", {
        actions: [
          {
            kind: "upload",
            ref: await ref("Attachment"),
            paths: ["bots/b1/report.txt", "shared/public.txt"],
            roots,
          },
        ],
      }),
    ).toMatchObject({ ok: true, completed: 1 });
    expect(
      await page
        .locator("#file")
        .evaluate((el: HTMLInputElement) => Array.from(el.files ?? [], (file) => file.name)),
    ).toEqual(["report.txt", "public.txt"]);
    expect(
      await page
        .locator("#file")
        .evaluate(async (el: HTMLInputElement) =>
          Promise.all(Array.from(el.files ?? [], (file) => file.text())),
        ),
    ).toEqual(["own fixture", "shared fixture"]);
    for (const name of ["bots/b2/private.txt", "bots/b1/escape.txt", "../outside"]) {
      const snap = await command("snapshot");
      const byName = (name: string) =>
        snap.elements.find((el: { name: string }) => el.name === name).ref;
      expect(
        await command("act", {
          actions: [
            { kind: "click", ref: byName("Click") },
            { kind: "upload", ref: byName("Attachment"), paths: [name], roots },
          ],
        }),
      ).toMatchObject({ ok: false });
      await expect(page.locator("#click")).not.toHaveAttribute("data-clicked", "1");
    }
    expect(
      await command("act", {
        actions: [{ kind: "upload", ref: await ref("Text"), paths: ["bots/b1/report.txt"], roots }],
      }),
    ).toMatchObject({ ok: false, completed: 0 });
    await page.locator("#file").evaluate((el: HTMLInputElement) => (el.multiple = false));
    expect(
      await command("act", {
        actions: [
          {
            kind: "upload",
            ref: await ref("Attachment"),
            paths: ["bots/b1/report.txt", "shared/public.txt"],
            roots,
          },
        ],
      }),
    ).toMatchObject({ ok: false, completed: 0 });
    await writeFile(path.join(home, "bots/b1/large.txt"), "x".repeat(101));
    expect(
      await command("act", {
        actions: [
          { kind: "upload", ref: await ref("Attachment"), paths: ["bots/b1/large.txt"], roots },
        ],
      }),
    ).toMatchObject({ ok: false });
  } finally {
    await context?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(home, { recursive: true, force: true });
    await rm(profile, { recursive: true, force: true });
  }
});
