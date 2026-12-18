import { describe, expect, it } from "vitest";
import { decodeLoginSecret, encodeLoginSecret, LoginSecretValue } from "./bots/bot-secrets.js";

describe("structured login values", () => {
  it("reads legacy encrypted values and writes canonical named fields", () => {
    const legacy = { username: " user@example.test ", password: " password with spaces " };
    const value = decodeLoginSecret(JSON.stringify(legacy));
    expect(value.fields).toEqual([
      { label: "Username", value: legacy.username, hidden: false },
      { label: "Password", value: legacy.password, hidden: true },
    ]);
    expect(JSON.parse(encodeLoginSecret(value))).toEqual({
      fields: [
        { label: "Username", value: legacy.username.trim(), hidden: false },
        { label: "Password", value: legacy.password, hidden: true },
      ],
    });
  });
  it("trims visible identifiers and preserves hidden bytes", () => {
    expect(
      LoginSecretValue.parse({
        fields: [
          { label: " Account ID ", value: " 123 ", hidden: false },
          { label: "PIN", value: " 456 ", hidden: true },
        ],
      }).fields,
    ).toEqual([
      { label: "Account ID", value: "123", hidden: false },
      { label: "PIN", value: " 456 ", hidden: true },
    ]);
  });
  it.each([
    { fields: [] },
    {
      fields: [
        { label: "PIN", value: "secret", hidden: true },
        { label: " pin ", value: "other", hidden: true },
      ],
    },
    { fields: [{ label: "Account", value: " ", hidden: false }] },
    {
      fields: Array.from({ length: 9 }, (_, index) => ({
        label: String(index),
        value: "x",
        hidden: true,
      })),
    },
    { fields: [{ label: "x", value: "x", hidden: true }], otp: "invalid-authenticator-key-0" },
    { username: "old", password: "old", fields: [] },
  ])("refuses incomplete, ambiguous or invalid structured login %j", (value) => {
    expect(LoginSecretValue.safeParse(value).success).toBe(false);
  });
});
