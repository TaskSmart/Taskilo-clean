import type { AdapterContext, WebProvider } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { FakeWebProvider } from "./providers/web/fake/fake-web.js";
import { KeylessHttpWebProvider } from "./providers/web/keyless-http/keyless-http-web.js";
import { ParallelWebProvider } from "./providers/web/parallel/parallel-web.js";
import { parallelMcpFixture } from "./providers/web/parallel/parallel-web.test-support.js";
import { clampOffset, MAX_WEB_FETCH_OFFSET, pageWindow } from "./web/web-limits.js";
import { webFetchFromTool } from "./web/web-tools.js";

const context: AdapterContext = {
  operationId: "pagination",
  traceId: "pagination",
  spaceId: "space",
  userId: "owner",
  signal: new AbortController().signal,
};
const url = "https://example.test/page";
const resolveHostname = async () => [{ address: "203.0.113.10", family: 4 as const }];

function fixture(kind: string, text: string): WebProvider {
  if (kind === "keyless")
    return new KeylessHttpWebProvider({
      resolveHostname,
      fetch: async () => new Response(text, { headers: { "content-type": "text/plain" } }),
    });
  if (kind === "parallel")
    return new ParallelWebProvider(
      parallelMcpFixture({
        result: {
          structuredContent: {
            results: [{ url, title: "Source", excerpts: [], full_content: text }],
          },
        },
      }).network,
    );
  const fake = new FakeWebProvider();
  fake.fetchResult = { url, title: "Source", text, truncated: false };
  return fake;
}

describe.each(["keyless", "parallel", "fake"])("%s web continuation", (kind) => {
  it("reconstructs the complete text from bounded pages without splitting surrogate pairs", async () => {
    const text = `${"a".repeat(99)}😀${"b".repeat(99)}🚀tail`;
    const provider = fixture(kind, text);
    let offset = 0,
      combined = "";
    let finished = false;
    for (let page = 0; page < 10; page++) {
      const result = await webFetchFromTool(provider, context, { url, maxChars: 100, offset });
      if ("error" in result) throw new Error(result.error);
      if (!("text" in result)) throw new Error("Expected a fetched text page");
      expect(result.text).not.toMatch(/[\uD800-\uDFFF]/u);
      if (!result.truncated) {
        combined += result.text;
        finished = true;
        break;
      }
      const content = result.text.split("\n\n[Content truncated;")[0]!;
      expect(content.length).toBeLessThanOrEqual(100);
      const next = Number(result.text.match(/continue with offset (\d+)/)?.[1]);
      expect(next).toBe(offset + content.length);
      expect(next).toBeGreaterThan(offset);
      combined += content;
      offset = next;
    }
    expect(finished).toBe(true);
    expect(combined).toBe(text);
  });

  it("returns an empty final page past the content and defaults negative offsets to zero", async () => {
    const provider = fixture(kind, "short page");
    expect(await webFetchFromTool(provider, context, { url, offset: 999 })).toMatchObject({
      text: "",
      truncated: false,
    });
    expect(await webFetchFromTool(provider, context, { url, offset: -1 })).toMatchObject({
      text: "short page",
      truncated: false,
    });
  });
});

it("applies an HTML offset to extracted text rather than source markup", async () => {
  const text = `${"one two three four five ".repeat(40)}last word`;
  const provider = new KeylessHttpWebProvider({
    resolveHostname,
    fetch: async () =>
      new Response(
        `<html><head><title>Doc</title></head><body><article><p>${text}</p></article></body></html>`,
        { headers: { "content-type": "text/html" } },
      ),
  });
  expect(
    await webFetchFromTool(provider, context, { url, maxChars: 100, offset: 150 }),
  ).toMatchObject({
    title: "Doc",
    text: `${text.slice(150, 250)}\n\n[Content truncated; continue with offset 250]`,
    truncated: true,
  });
});

it("drops a large remote prefix before applying the MCP result envelope limit", async () => {
  const offset = 600_000;
  const fixture = parallelMcpFixture({
    result: {
      structuredContent: {
        results: [
          {
            url,
            title: "Source",
            excerpts: [],
            full_content: `${"界".repeat(offset)}useful tail`,
          },
        ],
      },
    },
  });
  const provider = new ParallelWebProvider(fixture.network);
  expect(await webFetchFromTool(provider, context, { url, maxChars: 100, offset })).toMatchObject({
    text: "useful tail",
    truncated: false,
  });
});

it("applies the offset across joined remote excerpts as well as full content", async () => {
  const fixture = parallelMcpFixture({
    result: {
      structuredContent: {
        results: [
          {
            url,
            title: "Source",
            excerpts: ["first", "second", "third"],
          },
        ],
      },
    },
  });
  expect(
    await webFetchFromTool(new ParallelWebProvider(fixture.network), context, { url, offset: 9 }),
  ).toMatchObject({ text: "cond\n\nthird", truncated: false });
});

it("rejects excessive offsets before contacting a provider", async () => {
  const provider = fixture("fake", "short page");
  const fetch = vi.spyOn(provider, "fetch");
  expect(
    await webFetchFromTool(provider, context, { url, offset: MAX_WEB_FETCH_OFFSET + 1 }),
  ).toMatchObject({ error: expect.stringContaining("at most") });
  expect(fetch).not.toHaveBeenCalled();
});

it("validates excessive offsets on direct provider calls before network access", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const provider = new KeylessHttpWebProvider({ fetch, resolveHostname });
  await expect(provider.fetch({ url, offset: MAX_WEB_FETCH_OFFSET + 1 }, context)).rejects.toThrow(
    "at most",
  );
  expect(fetch).not.toHaveBeenCalled();
});

it("uses complete Unicode window lengths when enforcing the read limit", () => {
  expect(pageWindow("a😀tail", 2, 9, 10)).toEqual({
    text: "a\n\n[Content truncated; continue with offset 10]",
    truncated: true,
  });
  expect(pageWindow("a😀tail", 2, 10, 10)).toEqual({
    text: "a\n\n[Content truncated; stopped at the read limit]",
    truncated: true,
  });
  expect(pageWindow("😀tail", 1, 4)).toEqual({
    text: "\n\n[Content truncated; stopped at the read limit]",
    truncated: true,
  });
});

it.each([undefined, null, true, false, [], {}, "", "  ", Number.NaN, Number.POSITIVE_INFINITY, -1])(
  "defaults an invalid offset %j to zero",
  (value) => {
    expect(clampOffset(value)).toBe(0);
  },
);
it("accepts bounded numeric offsets and rounds down fractional offsets", () => {
  expect(clampOffset("12.9")).toBe(12);
  expect(clampOffset(MAX_WEB_FETCH_OFFSET)).toBe(MAX_WEB_FETCH_OFFSET);
});
