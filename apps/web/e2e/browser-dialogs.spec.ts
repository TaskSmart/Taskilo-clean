import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { Dialog } from "@playwright/test";
import { chromium, expect, test } from "@playwright/test";

const execute = promisify(execFile);
const helper = path.resolve(
  import.meta.dirname,
  "../../../infra/sandboxes/computer/rakazo-page-browser",
);
for (const kind of [
  "confirm",
  "prompt",
  "alert",
  "preexisting",
  "navigate-confirm",
  "navigate-alert",
] as const)
  test(`owned page dialogs preserve questions and stop action batches: ${kind}`, async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "browser-dialog-home-"));
    const profile = await mkdtemp(path.join(os.tmpdir(), "browser-dialog-profile-"));
    const server = http.createServer((req, res) => {
      res.setHeader("content-type", "text/html");
      const script =
        req.url === "/navigate-confirm"
          ? "<script>confirm('Navigation question')</script>"
          : req.url === "/navigate-alert"
            ? "<script>alert('Navigation information')</script>"
            : "";
      res.end(
        `<title>Dialog fixture</title>${script}<button id="confirm" onclick="document.body.dataset.answer=String(confirm('Continue?'))">Confirm</button><button id="prompt" onclick="document.body.dataset.answer=String(prompt('Name?'))">Prompt</button><button id="alert" onclick="alert('Information');document.body.dataset.answer='alert'">Alert</button><button id="later" onclick="this.dataset.clicked=1">Later</button>`,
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
      async function command(name: string, args: Record<string, unknown> = {}, timeout = 15000) {
        const { stdout } = await execute("python3", [helper, name, JSON.stringify(args)], {
          env: { ...process.env, HOME: home, RAKAZO_CDP_PORT: port },
          timeout,
        });
        return JSON.parse(stdout);
      }
      const page = context.pages()[0]!;
      await page.goto(`http://127.0.0.1:${address.port}`);
      const dialogs: Dialog[] = [];
      page.on("dialog", (dialog) => dialogs.push(dialog));
      const cdp = await context.newCDPSession(page);
      let closed = 0;
      cdp.on("Page.javascriptDialogClosed", () => {
        closed++;
      });
      await cdp.send("Page.enable");
      if (kind === "navigate-confirm" || kind === "navigate-alert") {
        const result = await command("navigate", {
          url: `http://127.0.0.1:${address.port}/${kind}`,
        });
        await expect.poll(() => dialogs.length).toBe(1);
        if (kind === "navigate-confirm") {
          expect(result).toMatchObject({
            ok: false,
            dialog: "confirm",
            fallback: "computer_act",
            uncertain: false,
          });
          expect(closed).toBe(0);
          await dialogs[0]!.dismiss();
        } else {
          expect(result, JSON.stringify(result)).toMatchObject({
            ok: true,
            note: expect.stringContaining("alert, now closed"),
          });
          await expect.poll(() => closed).toBe(1);
        }
      } else if (kind === "preexisting") {
        const opened = page.waitForEvent("dialog");
        await page.evaluate("setTimeout(() => document.querySelector('#confirm').click(), 100)");
        await opened;
        const result = await command(
          "act",
          {
            actions: [{ kind: "click", ref: "never-dispatched" }],
          },
          8000,
        );
        expect(result).toMatchObject({ ok: false, uncertain: false, fallback: "computer_act" });
        expect(result.error).toContain("open dialog may require desktop tools");
        expect(closed).toBe(0);
        await dialogs[0]!.dismiss();
        await expect(page.locator("body")).toHaveAttribute("data-answer", "false");
      } else {
        const snapshot = await command("snapshot");
        const ref = (name: string) =>
          snapshot.elements.find((el: { name: string; ref: string }) => el.name === name).ref;
        const result = await command("act", {
          actions: [
            { kind: "click", ref: ref(kind[0]!.toUpperCase() + kind.slice(1)) },
            { kind: "click", ref: ref("Later") },
          ],
        });
        expect(result, JSON.stringify(result)).toMatchObject({
          ok: false,
          completed: 0,
          uncertain: true,
        });
        await expect.poll(() => dialogs.length).toBe(1);
        if (kind === "alert") {
          expect(result.error).toContain("alert, now closed");
          expect(result.error).toContain("remaining steps did not run");
          await expect.poll(() => closed).toBe(1);
          await expect(page.locator("body")).toHaveAttribute("data-answer", "alert");
        } else {
          expect(result).toMatchObject({ dialog: kind, fallback: "computer_act" });
          expect(closed).toBe(0);
          await dialogs[0]!.dismiss();
          await expect(page.locator("body")).toHaveAttribute(
            "data-answer",
            kind === "confirm" ? "false" : "null",
          );
        }
      }
      await expect(page.locator("#later")).not.toHaveAttribute("data-clicked", "1");
      expect(await command("snapshot")).toMatchObject({ ok: true, title: "Dialog fixture" });
      await cdp.detach();
    } finally {
      await context?.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(home, { recursive: true, force: true });
      await rm(profile, { recursive: true, force: true });
    }
  });
