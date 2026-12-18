import { GeneratedSecretRules } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { generateSecretValue } from "./secrets/secret-generator.js";

describe("protected secret generation", () => {
  it.each([8, 20, 128])("includes every requested character class at length %i", (length) => {
    const value = generateSecretValue(GeneratedSecretRules.parse({ length }));
    expect(value).toHaveLength(length);
    expect(value).toMatch(/[a-z]/);
    expect(value).toMatch(/[A-Z]/);
    expect(value).toMatch(/[0-9]/);
    expect(value).toMatch(/[!@#$%^&*\-_=+?]/);
  });
  it("obeys restricted alphabets and custom punctuation", () => {
    const value = generateSecretValue(
      GeneratedSecretRules.parse({
        lowercase: false,
        uppercase: false,
        digits: false,
        allowedSymbols: "!_",
      }),
    );
    expect(value).toMatch(/^[!_]{20}$/);
    const numeric = generateSecretValue(
      GeneratedSecretRules.parse({
        lowercase: false,
        uppercase: false,
        symbols: false,
        length: 32,
      }),
    );
    expect(numeric).toMatch(/^[0-9]{32}$/);
  });
  it.each([
    { length: 7 },
    { length: 129 },
    { length: 8.5 },
    { lowercase: false, uppercase: false, digits: false, symbols: false },
    { allowedSymbols: "" },
    { allowedSymbols: "a" },
    { allowedSymbols: "\n" },
  ])("rejects invalid character rules %j", (rules) => {
    expect(GeneratedSecretRules.safeParse(rules).success).toBe(false);
  });
});
