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
for (const mode of ["initial", "click", "typing", "slow", "failure", "stream", "navigate"] as const)
  test(`owned page reads settle first-party loading with a bounded wait: ${mode}`, async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "browser-load-home-"));
    const profile = await mkdtemp(path.join(os.tmpdir(), "browser-load-profile-"));
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://fixture.test");
      if (url.pathname === "/events") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        res.write("data: fixture\n\n");
        return;
      }
      if (url.pathname === "/data") {
        const timer = setTimeout(
          () => {
            if (url.searchParams.get("mode") === "failure") {
              res.destroy();
              return;
            }
            res.setHeader("content-type", "text/plain");
            res.end(
              req.headers.cookie?.includes("session=fixture-auth")
                ? "Authenticated data"
                : "Sign in",
            );
          },
          url.searchParams.get("mode") === "slow" ? 5000 : 750,
        );
        res.on("close", () => clearTimeout(timer));
        return;
      }
      res.setHeader("content-type", "text/html");
      res.end(`<title>Loading fixture</title><div id="status">Sign in</div><button id="refresh" onclick="loadData()">Refresh</button><input aria-label="Search" oninput="clearTimeout(timer);timer=setTimeout(loadData,350)"><button onclick="window.events=new EventSource('/events');statusNode.textContent='Streaming'">Stream</button><script>
      const statusNode=document.querySelector('#status');let timer;
      function loadData(){statusNode.textContent='Updating';fetch('/data?mode=${mode}').then(r=>r.text()).then(text=>statusNode.textContent=text).catch(()=>statusNode.textContent='Request failed');}
      ${mode === "initial" || mode === "navigate" ? "loadData();" : "statusNode.textContent='Ready';"}
    </script>`);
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
      const origin = `http://127.0.0.1:${address.port}`;
      await context.addCookies([{ name: "session", value: "fixture-auth", url: origin }]);
      let port = "";
      await expect(async () => {
        port = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]!;
        expect(port).toMatch(/^\d+$/);
      }).toPass({ timeout: 5000 });
      async function command(name: string, args: Record<string, unknown> = {}, timeout = 25000) {
        const { stdout } = await execute("python3", [helper, name, JSON.stringify(args)], {
          env: { ...process.env, HOME: home, RAKAZO_CDP_PORT: port },
          timeout,
        });
        return JSON.parse(stdout);
      }
      const page = context.pages()[0]!;
      if (mode === "navigate") {
        await page.goto(`${origin}/blank`);
        const result = await command("navigate", { url: `${origin}/destination` });
        expect(result, JSON.stringify(result)).toMatchObject({
          ok: true,
          title: "Loading fixture",
          tree: expect.stringContaining("Authenticated data"),
        });
        expect(result.loading).toBeFalsy();
        expect(result.elements.some((el: { name: string }) => el.name === "Refresh")).toBe(true);
      } else {
        await page.goto(origin);
        if (mode === "initial") {
          const result = await command("snapshot");
          expect(result, JSON.stringify(result)).toMatchObject({
            ok: true,
            tree: expect.stringContaining("Authenticated data"),
          });
          expect(result.loading).toBeFalsy();
        } else {
          const snapshot = await command("snapshot");
          const name = mode === "typing" ? "Search" : mode === "stream" ? "Stream" : "Refresh";
          const ref = snapshot.elements.find(
            (el: { name: string; ref: string }) => el.name === name,
          ).ref;
          const result = await command(
            "act",
            {
              actions: [
                mode === "typing"
                  ? { kind: "type", ref, text: "fixture query" }
                  : { kind: "click", ref },
              ],
            },
            mode === "slow" ? 4500 : mode === "stream" ? 2500 : undefined,
          );
          expect(result, JSON.stringify(result)).toMatchObject({ ok: true, completed: 1 });
          if (mode === "slow") {
            expect(result).toMatchObject({
              loading: true,
              tree: expect.stringContaining("Updating"),
            });
            await expect(page.locator("#status")).toHaveText("Authenticated data", {
              timeout: 10000,
            });
            expect((await command("snapshot")).loading).toBeFalsy();
          } else {
            expect(result.tree).toContain(
              mode === "failure"
                ? "Request failed"
                : mode === "stream"
                  ? "Streaming"
                  : "Authenticated data",
            );
            expect(result.loading).toBeFalsy();
          }
        }
      }
    } finally {
      await context?.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(home, { recursive: true, force: true });
      await rm(profile, { recursive: true, force: true });
    }
  });
