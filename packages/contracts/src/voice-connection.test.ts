import { expect, it } from "vitest";
import { appContract } from "./rpc/app-contract.js";

it("allows catalog-dependent authentication and bounds voice credentials", () => {
  const schema = appContract.voice.connect["~orpc"].inputSchema!;
  expect(schema.safeParse({ provider: "macos" }).success).toBe(true);
  expect(schema.safeParse({ provider: "macos", apiKey: "" }).success).toBe(true);
  for (const provider of ["openai", "fish-audio", "scripted", "unknown"]) {
    // Only the server can decide whether the account has a compatible model connection.
    expect(schema.safeParse({ provider, apiKey: "" }).success).toBe(true);
    expect(schema.safeParse({ provider, apiKey: "too-short".repeat(3000) }).success).toBe(false);
  }
  expect(schema.safeParse({ provider: "openai", apiKey: "valid-test-key" }).success).toBe(true);
});

it("accepts keyless compatible servers, requires their URL and bounds model settings", () => {
  const schema = appContract.voice.connect["~orpc"].inputSchema!;
  expect(
    schema.safeParse({
      provider: "openai-compatible",
      baseUrl: "http://127.0.0.1:8810",
    }).success,
  ).toBe(true);
  for (const input of [
    { provider: "openai-compatible" },
    { provider: "openai-compatible", baseUrl: " " },
    { provider: "openai-compatible", baseUrl: "x".repeat(2049) },
    {
      provider: "openai-compatible",
      baseUrl: "http://127.0.0.1",
      ttsModel: "x".repeat(201),
    },
    {
      provider: "openai-compatible",
      baseUrl: "http://127.0.0.1",
      sttModel: "x".repeat(201),
    },
  ])
    expect(schema.safeParse(input).success).toBe(false);
});

it("accepts optional catalog language filters while keeping legacy clients valid", () => {
  const schema = appContract.voice.voices["~orpc"].inputSchema!;
  for (const input of [
    {},
    { provider: "fish-audio" },
    { provider: "fish-audio", language: "de-DE" },
    { language: "" },
  ])
    expect(schema.safeParse(input).success).toBe(true);
  expect(schema.safeParse({ language: "x".repeat(36) }).success).toBe(false);
  expect(schema.safeParse({ language: 42 }).success).toBe(false);
});
