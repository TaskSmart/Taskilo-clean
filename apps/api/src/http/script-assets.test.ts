import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { DIAGRAM_SCRIPT_PATH, mountScriptAssets } from "./script-assets.js";

const app = new Hono();
mountScriptAssets(app);
describe("diagram assets", () => {
  it("serves the pinned renderer without authentication", async () => {
    const response = await app.request(DIAGRAM_SCRIPT_PATH);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("public, max-age=86400");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toContain('globalThis["mermaid"]');
  });
  it("answers a revalidation without the body only when a tag matches", async () => {
    const etag = (await app.request(DIAGRAM_SCRIPT_PATH)).headers.get("etag") ?? "";
    const revalidate = (validator: string) =>
      app.request(DIAGRAM_SCRIPT_PATH, { headers: { "if-none-match": validator } });
    for (const validator of [etag, `W/${etag}`, `"other,tag", W/${etag}, "another"`, " * "]) {
      const response = await revalidate(validator);
      expect(response.status, validator).toBe(304);
      expect(await response.text()).toBe("");
      expect(response.headers.get("etag")).toBe(etag);
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    }
    for (const validator of ['"other,tag"', 'W/"other"', '"other", "another"']) {
      const response = await revalidate(validator);
      expect(response.status, validator).toBe(200);
      expect((await response.text()).length).toBeGreaterThan(0);
    }
  });
});
