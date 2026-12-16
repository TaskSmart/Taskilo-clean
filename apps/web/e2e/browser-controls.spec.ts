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
test("query snapshots reach late dropdowns and refuse invalid selections without mutation", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "browser-controls-home-"));
  const profile = await mkdtemp(path.join(os.tmpdir(), "browser-controls-profile-"));
  const server = http.createServer((_req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(
      `<title>Controls fixture</title>${Array.from({ length: 90 }, (_, i) => `<button>Earlier ${i}</button>`).join("")}<form><label>Livraison région<select id="country"><option value="ke">Kenya</option><option value="fr">France</option><option disabled>Disabled</option><optgroup disabled><option>Group disabled</option></optgroup><option value="a">Duplicate</option><option value="b">Duplicate</option></select></label><button>Continue</button></form><input aria-label="Legacy email" value="legacysecretfixture"><textarea aria-label="Legacy notes">legacytextfixture</textarea>`,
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
    const cdp = await context.newCDPSession(page);
    const frames = await cdp.send("Page.getFrameTree");
    const world = await cdp.send("Page.createIsolatedWorld", {
      frameId: frames.frameTree.frame.id,
      worldName: "rakazo-page-browser",
    });
    await cdp.send("Runtime.evaluate", {
      expression: "window.__rakazoPageBrowser = {}",
      contextId: world.executionContextId,
    });
    expect((await command("snapshot", { query: "legacysecretfixture" })).elements).toEqual([]);
    expect((await command("snapshot", { query: "legacytextfixture" })).elements).toEqual([]);
    expect((await command("snapshot")).elements).toHaveLength(80);
    const snapshot = () => command("snapshot", { query: "LIVRAISON regi" });
    const first = await snapshot();
    expect(first.elements.map((el: { role: string }) => el.role)).toEqual(["combobox", "button"]);
    expect(first.tree).toContain("France");
    let ref = first.elements[0].ref;
    const fill = (text: string) => command("act", { actions: [{ kind: "fill", ref, text }] });
    expect(await fill("France")).toMatchObject({ ok: true, completed: 1 });
    await expect(page.locator("#country")).toHaveValue("fr");
    for (const text of ["Missing", "Disabled", "Group disabled", "Duplicate"]) {
      ref = (await snapshot()).elements[0].ref;
      expect(await fill(text)).toMatchObject({ ok: false, completed: 0, uncertain: false });
      await expect(page.locator("#country")).toHaveValue("fr");
    }
    ref = (await snapshot()).elements[0].ref;
    expect(await command("act", { actions: [{ kind: "type", ref, text: "ke" }] })).toMatchObject({
      ok: false,
      completed: 0,
      uncertain: false,
    });
    ref = (await snapshot()).elements[0].ref;
    expect(await fill("ke")).toMatchObject({ ok: true });
    await expect(page.locator("#country")).toHaveValue("ke");
    ref = (await snapshot()).elements[0].ref;
    await snapshot();
    expect(await fill("fr")).toMatchObject({ ok: false, completed: 0, uncertain: false });
    await expect(page.locator("#country")).toHaveValue("ke");
    expect((await command("snapshot", { query: "unmatchedword" })).elements).toEqual([]);
    await cdp.detach();
  } finally {
    await context?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(home, { recursive: true, force: true });
    await rm(profile, { recursive: true, force: true });
  }
});
