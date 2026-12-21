import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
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
function fixturePdf() {
  const stream = "BT /F1 12 Tf 20 60 Td (Synthetic report) Tj ET";
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 120]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>",
    `<</Length ${Buffer.byteLength(stream)}>>\nstream\n${stream}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    "<</Title(Synthetic report)>>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R/Info 6 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

for (const mode of ["navigate", "popup"] as const) {
  test(`a displayed PDF is saved through its owned browser session once per document: ${mode}`, async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "browser-pdf-home-"));
    const profile = await mkdtemp(path.join(os.tmpdir(), "browser-pdf-profile-"));
    const pdf = fixturePdf();
    const requests: string[] = [];
    const errors: string[] = [];
    const server = http.createServer((req, res) => {
      requests.push(`${req.url} ${req.headers.cookie}`);
      if (req.url === "/inline.pdf") {
        if (!req.headers.cookie?.includes("auth=synthetic")) {
          res.writeHead(403);
          res.end();
          return;
        }
        res.writeHead(200, {
          "content-type": "application/pdf",
          "content-disposition": 'inline; filename="report.pdf"',
        });
        res.end(pdf);
        return;
      }
      res.setHeader("content-type", "text/html");
      res.end(
        "<title>PDF fixture</title><button onclick=\"const w=window.open(&quot;about:blank&quot;);fetch('/inline.pdf').then(r=>r.blob()).then(b=>w.location.href=window.URL.createObjectURL(b))\">Open PDF</button>",
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("No fixture address");
    const base = `http://127.0.0.1:${addr.port}`;
    let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
    try {
      context = await chromium.launchPersistentContext(profile, {
        channel: "chromium",
        headless: true,
        args: ["--remote-debugging-port=0"],
      });
      let port = "";
      await expect(async () => {
        port = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]!;
        expect(port).toMatch(/^\d+$/);
      }).toPass({ timeout: 5000 });
      await context.addCookies([{ url: base, name: "auth", value: "synthetic" }]);
      const page = context.pages()[0]!;
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (e) => {
        if (e.type() === "error") errors.push(e.text());
      });
      await page.goto(base);
      async function command(name: string, args: Record<string, unknown> = {}) {
        const { stdout } = await execute(
          "python3",
          [helper, name, JSON.stringify({ downloads: "bots/b1/Downloads", ...args })],
          {
            env: { ...process.env, HOME: home, RAKAZO_CDP_PORT: port },
            timeout: 30000,
          },
        );
        return JSON.parse(stdout);
      }
      let target = page;
      if (mode === "popup") {
        const opened = context.waitForEvent("page", { timeout: 5000 });
        await page.getByRole("button", { name: "Open PDF" }).click();
        target = await opened;
        await expect(async () => {
          const state = await target.evaluate(() => ({
            type: document.contentType,
            url: location.href,
            body: document.body?.innerText.slice(0, 100),
          }));
          expect(state, JSON.stringify({ state, requests, errors })).toMatchObject({
            type: "application/pdf",
          });
        }).toPass({ timeout: 5000 });
      }
      const result =
        mode === "navigate"
          ? await command("navigate", { url: `${base}/inline.pdf` })
          : await command("snapshot");
      expect(result, JSON.stringify(result)).toMatchObject({
        ok: true,
        downloads: [
          {
            path: expect.stringMatching(/^bots\/b1\/Downloads\/.+\.pdf$/),
            size: pdf.length,
            type: "application/pdf",
          },
        ],
      });
      const file = result.downloads[0];
      expect(await readFile(path.join(home, file.path))).toEqual(pdf);
      if (mode === "navigate") expect(target.url()).toBe(`${base}/inline.pdf`);
      else expect(target.url()).toMatch(/^blob:/);
      const next = await command("snapshot");
      expect(next, JSON.stringify(next)).toMatchObject({ ok: true });
      expect(next.downloads).toBeUndefined();
      expect(await readdir(path.join(home, "bots/b1/Downloads"))).toEqual([file.name]);
    } finally {
      await context?.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(home, { recursive: true, force: true });
      await rm(profile, { recursive: true, force: true });
    }
  });
}
