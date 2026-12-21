import { describe, expect, it } from "vitest";
import { ModelConnectInputSchema } from "./model-connections.js";
import { ModelHeadersSchema, modelHeadersInput } from "./model-headers.js";

describe("model header edits", () => {
  it("distinguishes untouched, clear and replacement", () => {
    expect(modelHeadersInput(null)).toBeUndefined();
    expect(modelHeadersInput([])).toEqual({});
    expect(modelHeadersInput([{ name: " x-session ", value: "secret" }])).toEqual({
      "x-session": "secret",
    });
  });
  it("does not collapse duplicate names or echo secrets", () => {
    expect(() =>
      modelHeadersInput([
        { name: "X-A", value: "secret" },
        { name: "x-a", value: "secret" },
      ]),
    ).toThrow(/^Invalid custom headers$/);
    expect(() => modelHeadersInput([{ name: "authorization", value: "secret" }])).toThrow(
      /^Invalid custom headers$/,
    );
  });
});

it("rejects empty header values", () => {
  expect(ModelHeadersSchema.safeParse({ "x-session": "" }).success).toBe(false);
  expect(() => modelHeadersInput([{ name: "x-session", value: "" }])).toThrow(
    /^Invalid custom headers$/,
  );
});

it("rejects exact duplicate rows before constructing a header map", () => {
  expect(() =>
    modelHeadersInput([
      { name: "x-a", value: "one" },
      { name: "x-a", value: "two" },
    ]),
  ).toThrow(/^Invalid custom headers$/);
});

it.each([
  { Authorization: "bad" },
  { Expect: "bad" },
  { "proxy-test": "bad" },
  { "sec-test": "bad" },
  { "bad name": "bad" },
  { "x-test": "bad\r\ninjected" },
  { "x-test": "bad\0value" },
  { "x-test": "x".repeat(1025) },
  { "X-Test": "a", "x-test": "b" },
  { "x-test": "one", " x-test ": "two" },
  { ["x".repeat(257)]: "value" },
  Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`x-${i}`, "value"])),
])("rejects unsafe header maps", (headers) => {
  expect(ModelHeadersSchema.safeParse(headers).success).toBe(false);
});

it("accepts custom headers only for compatible connections", () => {
  const headers = { "x-subscription": "fake-test-secret" };
  expect(
    ModelConnectInputSchema.safeParse({
      provider: "openai-compatible",
      baseUrl: "http://127.0.0.1:8000/v1",
      modelId: "fixture",
      headers,
    }).success,
  ).toBe(true);
  expect(
    ModelConnectInputSchema.safeParse({ provider: "openrouter", apiKey: "fake-key", headers })
      .success,
  ).toBe(false);
});
