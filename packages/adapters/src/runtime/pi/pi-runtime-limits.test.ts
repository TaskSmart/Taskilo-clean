import { DEFAULT_MODEL_MAX_TOKENS } from "@rakazo/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  billedPromptTokens,
  clipToolResultContent,
  clipToolResultText,
  MODEL_CONNECT_TIMEOUT_MS,
  MODEL_STREAM_IDLE_TIMEOUT_MS,
  MODEL_STREAM_TIMEOUT_MS,
  modelConnectTimeoutMs,
  modelStreamIdleTimeoutMs,
  modelStreamMaxRetries,
  modelStreamTimeoutMs,
  operatorMaxTokens,
  REASONING_MODEL_MAX_TOKENS,
  resolveCompletionMaxTokens,
  TOOL_RESULT_TEXT_LIMIT,
} from "./pi-runtime-limits.js";

describe("modelStreamMaxRetries", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("defaults to one retry when unset", () => {
    vi.stubEnv("MODEL_STREAM_MAX_RETRIES", undefined);
    expect(modelStreamMaxRetries()).toBe(1);
  });

  it.each(["0", "1", "2", "3", "4", "5", " 3 "])("accepts %j", (value) => {
    vi.stubEnv("MODEL_STREAM_MAX_RETRIES", value);
    expect(modelStreamMaxRetries()).toBe(Number(value));
  });

  it.each(["", " ", "-1", "6", "1.5", "NaN", "Infinity", "three", "3retries"])(
    "falls back to one retry for %j",
    (value) => {
      vi.stubEnv("MODEL_STREAM_MAX_RETRIES", value);
      expect(modelStreamMaxRetries()).toBe(1);
    },
  );
});

describe("billedPromptTokens", () => {
  it("adds cache read and write onto uncached input so the meter matches provider cost", () => {
    expect(
      billedPromptTokens({
        input: 12,
        output: 40,
        cacheRead: 8_000,
        cacheWrite: 200,
      }),
    ).toEqual({
      inputTokens: 8_212,
      outputTokens: 40,
      cacheReadTokens: 8_000,
      cacheWriteTokens: 200,
    });
  });

  it("keeps uncached-only usage unchanged when cache fields are absent", () => {
    expect(billedPromptTokens({ input: 100, output: 20 })).toEqual({
      inputTokens: 100,
      outputTokens: 20,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });

  it("treats a fully cached prompt as billed input rather than zero", () => {
    expect(
      billedPromptTokens({
        input: 0,
        output: 15,
        cacheRead: 12_500,
        cacheWrite: 0,
      }),
    ).toEqual({
      inputTokens: 12_500,
      outputTokens: 15,
      cacheReadTokens: 12_500,
      cacheWriteTokens: 0,
    });
  });

  it("reports the cache halves alongside the billed total", () => {
    expect(billedPromptTokens({ input: 100, cacheRead: 40, cacheWrite: 10, output: 5 })).toEqual({
      inputTokens: 150,
      cacheReadTokens: 40,
      cacheWriteTokens: 10,
      outputTokens: 5,
    });
  });

  it("floors missing or negative cache counts at zero", () => {
    expect(billedPromptTokens({ input: 100, cacheRead: -40, output: 5 })).toEqual({
      inputTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 5,
    });
  });
});

describe("resolveCompletionMaxTokens", () => {
  it("lets an operator limit replace the default, but not a configured field", () => {
    expect(resolveCompletionMaxTokens(20000, undefined, undefined, false, 120000, 20000)).toBe(
      20000,
    );
    expect(resolveCompletionMaxTokens(100, undefined, undefined, false, 120000, 100)).toBe(100);
    expect(resolveCompletionMaxTokens(20000, 2048, undefined, false, 120000, 20000)).toBe(2048);
    // The window bound and an agent-supplied cap still apply.
    expect(resolveCompletionMaxTokens(20000, undefined, undefined, false, 32000, 20000)).toBe(8000);
    expect(resolveCompletionMaxTokens(20000, undefined, 1000, false, undefined, 20000)).toBe(1000);
  });
  it("takes an operator limit only from the local provider, and only when it is set", () => {
    vi.stubEnv("RAKAZO_LOCAL_MAX_TOKENS", "");
    expect(operatorMaxTokens({ provider: "local", maxTokens: 4096 })).toBeUndefined();
    vi.stubEnv("RAKAZO_LOCAL_MAX_TOKENS", "20000");
    expect(operatorMaxTokens({ provider: "local", maxTokens: 20000 })).toBe(20000);
    expect(operatorMaxTokens({ provider: "openai-compatible", maxTokens: 20000 })).toBeUndefined();
    expect(operatorMaxTokens({ provider: "openrouter", maxTokens: 20000 })).toBeUndefined();
    vi.unstubAllEnvs();
  });
  it("uses the shared default instead of a model-card ceiling", () => {
    expect(resolveCompletionMaxTokens(128000)).toBe(DEFAULT_MODEL_MAX_TOKENS);
  });
  it("honors a configured escape hatch up to the model cap", () => {
    expect(resolveCompletionMaxTokens(128000, 8192)).toBe(8192);
    expect(resolveCompletionMaxTokens(2048, 8192)).toBe(2048);
  });
  it("clamps an agent-supplied options maxTokens to the user cap", () => {
    expect(resolveCompletionMaxTokens(128000, undefined, 128000)).toBe(DEFAULT_MODEL_MAX_TOKENS);
    expect(resolveCompletionMaxTokens(128000, 16384, 128000)).toBe(16384);
  });
  it("gives a reasoning model room for thinking and a reply", () => {
    expect(resolveCompletionMaxTokens(128000, undefined, undefined, true)).toBe(
      REASONING_MODEL_MAX_TOKENS,
    );
    // A smaller model ceiling still wins.
    expect(resolveCompletionMaxTokens(8192, undefined, undefined, true)).toBe(8192);
  });
  it("keeps the configured cap and the non-reasoning default intact", () => {
    expect(resolveCompletionMaxTokens(128000, 8192, undefined, true)).toBe(8192);
    expect(resolveCompletionMaxTokens(128000, undefined, undefined, false)).toBe(
      DEFAULT_MODEL_MAX_TOKENS,
    );
  });
});

describe("clipToolResultText", () => {
  it("bounds oversized tool output for the in-turn transcript", () => {
    const text = "x".repeat(TOOL_RESULT_TEXT_LIMIT + 50);
    const clipped = clipToolResultText(text);
    expect(clipped.endsWith("…")).toBe(true);
    expect(clipped.length).toBe(TOOL_RESULT_TEXT_LIMIT + 1);
  });
  it("does not split an emoji at the limit", () => {
    const clipped = clipToolResultText(`${"a".repeat(89)}😀b`, 90);
    expect(clipped).toBe(`${"a".repeat(89)}…`);
  });
  it("keeps an emoji that ends exactly at the limit", () => {
    expect(clipToolResultText(`${"a".repeat(88)}😀b`, 90)).toBe(`${"a".repeat(88)}😀…`);
  });
});

describe("clipToolResultContent", () => {
  it("does not split an emoji where the shared budget runs out", () => {
    const clipped = clipToolResultContent(
      [
        { type: "text" as const, text: "a".repeat(10) },
        { type: "text" as const, text: `${"b".repeat(4)}😀tail` },
      ],
      15,
    );
    const last = clipped[1] as {
      text: string;
    };
    expect(last.text).toBe(`${"b".repeat(4)}…`);
  });
  it("shares one character budget across all text parts and leaves images", () => {
    const first = "a".repeat(TOOL_RESULT_TEXT_LIMIT - 10);
    const second = "b".repeat(40);
    const image = { type: "image" as const, data: "iVBORw0KGgo=", mimeType: "image/png" as const };
    const clipped = clipToolResultContent([
      { type: "text" as const, text: first },
      image,
      { type: "text" as const, text: second },
      { type: "text" as const, text: "later omitted" },
    ]);
    expect(clipped).toHaveLength(3);
    expect(clipped[0]).toEqual({ type: "text", text: first });
    expect(clipped[1]).toEqual(image);
    const overflow = clipped[2] as {
      type: "text";
      text: string;
    };
    expect(overflow.type).toBe("text");
    expect(overflow.text.endsWith("…")).toBe(true);
    expect(overflow.text.startsWith("b")).toBe(true);
    expect(overflow.text.length).toBe(11);
    const textChars = clipped
      .filter((part) => part.type === "text")
      .reduce((sum, part) => sum + part.text.replace(/…$/, "").length, 0);
    expect(textChars).toBe(TOOL_RESULT_TEXT_LIMIT);
  });
});

it("does not split an emoji at a tool output boundary", () => {
  expect(clipToolResultText("x😀end", 2)).toBe("x…");
  expect(clipToolResultText("x😀end", 3)).toBe("x😀…");
});

describe("modelStreamIdleTimeoutMs", () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each([undefined, "", " ", "-1", "1.5", "NaN", "Infinity", "2147483648", "3ms"])(
    "defaults for %j",
    (value) => {
      vi.stubEnv("MODEL_STREAM_IDLE_TIMEOUT_MS", value);
      expect(modelStreamIdleTimeoutMs()).toBe(MODEL_STREAM_IDLE_TIMEOUT_MS);
    },
  );
  it.each(["0", "500", " 2000 ", "2147483647"])("accepts %j", (value) => {
    vi.stubEnv("MODEL_STREAM_IDLE_TIMEOUT_MS", value);
    expect(modelStreamIdleTimeoutMs()).toBe(Number(value));
  });
});

describe.each([
  ["MODEL_STREAM_TIMEOUT_MS", modelStreamTimeoutMs, MODEL_STREAM_TIMEOUT_MS, 1000, 2147483647],
  ["MODEL_CONNECT_TIMEOUT_MS", modelConnectTimeoutMs, MODEL_CONNECT_TIMEOUT_MS, 1000, 300000],
  [
    "MODEL_STREAM_IDLE_TIMEOUT_MS",
    modelStreamIdleTimeoutMs,
    MODEL_STREAM_IDLE_TIMEOUT_MS,
    0,
    2147483647,
  ],
] as const)("%s", (name, read, fallback, minimum, maximum) => {
  afterEach(() => vi.unstubAllEnvs());
  it("accepts supported whole-millisecond values and retains defaults for invalid values", () => {
    vi.stubEnv(name, undefined);
    expect(read()).toBe(fallback);
    for (const value of [minimum, 240000, maximum]) {
      vi.stubEnv(name, String(value));
      expect(read()).toBe(value);
    }
    for (const value of [
      "",
      " ",
      String(minimum - 1),
      String(maximum + 1),
      "-1000",
      "1500.5",
      "Infinity",
      "10m",
    ]) {
      vi.stubEnv(name, value);
      expect(read()).toBe(fallback);
    }
  });
});
