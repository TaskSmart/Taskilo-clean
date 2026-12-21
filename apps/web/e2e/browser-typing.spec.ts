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
for (const mode of [
  "replace",
  "saved-prefix",
  "focus",
  "maxlength",
  "multiline",
  "editable",
  "singleline",
  "long",
  "code",
  "rerender-code",
  "navigation",
  "last-navigation",
  "confirm",
] as const)
  test(`native browser typing keeps focus and known progress: ${mode}`, async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "browser-typing-home-"));
    const profile = await mkdtemp(path.join(os.tmpdir(), "browser-typing-profile-"));
    const code = (prefix: string) =>
      Array.from(
        { length: 4 },
        (_, i) => `<input maxlength="1" aria-label="Code ${i + 1}" value="${prefix}">`,
      ).join("");
    const unnamed = Array.from(
      { length: 4 },
      (_, i) =>
        `<input data-at="${i}" maxlength="1" ${i === 0 ? 'aria-label="Verification digit 1"' : ""} value="9" oninput="redraw(this)">`,
    ).join("");
    const server = http.createServer((req, res) => {
      res.setHeader("content-type", "text/html; charset=utf-8");
      if (req.url === "/next") {
        res.end('<title>Next page</title><input aria-label="Next field">');
        return;
      }
      const fields =
        mode === "code"
          ? `<section id="group">${code("9")}${code("8")}</section>`
          : mode === "rerender-code"
            ? `<section id="group">${unnamed}</section>`
            : mode === "editable"
              ? '<div contenteditable="true" role="textbox" aria-label="Field" id="field">prefix</div>'
              : mode === "multiline"
                ? '<textarea aria-label="Field" id="field">prefix</textarea>'
                : `<input aria-label="Field" id="field" ${mode === "maxlength" ? 'maxlength="2"' : ""} value="${mode === "replace" || mode === "long" ? "prefix" : ""}">`;
      res.end(`<title>Typing fixture</title><style>input{width:40px}</style><form onsubmit="event.preventDefault();window.submitted=true">${fields}<input id="other" aria-label="Other"><button id="later" type="button" onclick="window.later=true">Later</button></form><script>
    const mode=${JSON.stringify(mode)};window.events=[];window.submitted=false;window.later=false;
    document.addEventListener('input',event=>window.events.push({trusted:event.isTrusted,target:event.target.getAttribute('aria-label')}));
    document.addEventListener('input',event=>{if(mode==='saved-prefix'&&event.target.id==='field'){const field=event.target;const copy=field.cloneNode();copy.value=field.value;field.replaceWith(copy);copy.focus();}});
    const field=document.getElementById('field');
    if(field)field.addEventListener('input',()=>{
      if(mode==='focus')document.getElementById('other').focus();
      if(mode==='navigation'||mode==='last-navigation')location.href='/next';
      if(mode==='confirm')confirm('Keep this question open?');
    });
    if(mode==='code'){const fields=[...document.querySelectorAll('#group input')];fields.forEach((field,i)=>field.addEventListener('input',()=>{if(field.value&&i<fields.length-1)fields[i+1].focus();}));}
    window.redraw=field=>{const group=document.getElementById('group');const at=Number(field.dataset.at);const values=[...group.querySelectorAll('input')].map(el=>el.value);group.innerHTML=values.map((value,i)=>'<input data-at="'+i+'" maxlength="1" '+(i===0?'aria-label="Verification digit 1"':'')+' value="'+value+'" oninput="redraw(this)">').join('');group.querySelectorAll('input')[values[at]?Math.min(at+1,3):at].focus();};
   </script>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No fixture address");
    let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
    let question: Dialog | undefined;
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
      page.on("dialog", (dialog) => {
        question = dialog;
      });
      await page.goto(`http://127.0.0.1:${address.port}`);
      if (mode === "saved-prefix") {
        const html = await page.content();
        await context.route("https://typing.example.test/**", (route) =>
          route.fulfill({ contentType: "text/html", body: html }),
        );
        await page.goto("https://typing.example.test/");
      }
      let first = await command("snapshot");
      const privatePrefix = "private-fixture-prefix";
      if (mode === "saved-prefix") {
        const ref = first.elements.find((el: { name: string }) => el.name === "Field").ref;
        first = await command("act", {
          actions: [
            {
              kind: "fill",
              ref,
              text: privatePrefix,
              field: "username",
              origin: "https://typing.example.test",
            },
          ],
        });
        expect(first.ok).toBe(true);
        expect(JSON.stringify(first)).not.toContain(privatePrefix);
      }
      const target = first.elements.find(
        (el: { name: string }) =>
          el.name ===
          (mode === "code"
            ? "Code 1"
            : mode === "rerender-code"
              ? "Verification digit 1"
              : "Field"),
      );
      expect(target).toBeDefined();
      const text =
        mode === "code" || mode === "rerender-code"
          ? "1234"
          : mode === "multiline" || mode === "editable"
            ? "\nxé😀"
            : mode === "singleline"
              ? "a\r\nb"
              : mode === "long"
                ? "é".repeat(40)
                : mode === "last-navigation"
                  ? "a"
                  : "abcd";
      const result = await command("act", {
        actions: [
          { kind: "type", ref: target.ref, text },
          ...(mode === "focus" || mode === "maxlength"
            ? [
                {
                  kind: "click",
                  ref: first.elements.find((el: { name: string }) => el.name === "Later").ref,
                },
              ]
            : []),
        ],
      });
      if (mode === "saved-prefix") {
        expect(result).toMatchObject({ ok: false, completed: 0, uncertain: false });
        expect(JSON.stringify(result)).not.toContain(privatePrefix);
        await expect(page.locator("#field")).toHaveValue("a");
      } else if (mode === "focus" || mode === "maxlength") {
        expect(result).toMatchObject({
          ok: false,
          completed: mode === "focus" ? 0 : 1,
          uncertain: false,
        });
        expect(result.fallback).toBeUndefined();
        await expect(page.locator("#field")).toHaveValue(mode === "focus" ? "a" : "ab");
        await expect(page.locator("#other")).toHaveValue("");
        expect(
          await page.evaluate(() => Boolean((window as unknown as { later: boolean }).later)),
        ).toBe(false);
      } else if (mode === "navigation" || mode === "last-navigation") {
        expect(result).toMatchObject(
          mode === "navigation"
            ? { ok: false, completed: 0, uncertain: false }
            : { ok: true, completed: 1 },
        );
        await expect(page).toHaveURL(/\/next$/);
        await expect(page.getByRole("textbox", { name: "Next field" })).toHaveValue("");
      } else if (mode === "confirm") {
        expect(result).toMatchObject({
          ok: false,
          completed: 0,
          uncertain: true,
          dialog: "confirm",
        });
        expect(question).toBeDefined();
        await question!.dismiss();
        question = undefined;
      } else {
        expect(result).toMatchObject({ ok: true, completed: 1 });
        if (mode === "code" || mode === "rerender-code") {
          const values = await page
            .locator("#group input")
            .evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value));
          expect(values.slice(0, 4)).toEqual(["1", "2", "3", "4"]);
          if (mode === "code") expect(values.slice(4)).toEqual(["8", "8", "8", "8"]);
        } else if (mode === "editable") {
          expect(await page.locator("#field").innerText()).toBe(text);
        } else
          await expect(page.locator("#field")).toHaveValue(mode === "singleline" ? "ab" : text);
        expect(
          await page.evaluate(() =>
            Boolean((window as unknown as { submitted: boolean }).submitted),
          ),
        ).toBe(false);
        if (mode !== "code" && mode !== "rerender-code")
          expect(
            await page.evaluate(() =>
              (window as unknown as { events: { trusted: boolean }[] }).events.every(
                (event) => event.trusted,
              ),
            ),
          ).toBe(true);
      }
    } finally {
      if (question) await question.dismiss().catch(() => undefined);
      await context?.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(home, { recursive: true, force: true });
      await rm(profile, { recursive: true, force: true });
    }
  });
