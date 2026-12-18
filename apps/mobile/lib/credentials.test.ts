import { decodeLoginSecret } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type { CredentialForm } from "./credentials";
import { credentialSubmission } from "./credentials";

const form: CredentialForm = {
  name: "site_login",
  type: "login",
  origin: "https://example.test",
  username: "user@example.test",
  value: "fixture-password",
  headerName: "X-Key",
};
describe("mobile credential submissions", () => {
  it("encodes login values only in the protected RPC value", () => {
    const result = credentialSubmission("bot", form);
    expect(decodeLoginSecret(result.value)).toEqual({
      fields: [
        { label: "Username", value: form.username, hidden: false },
        { label: "Password", value: form.value, hidden: true },
      ],
    });
    expect(JSON.stringify(result.destination)).not.toContain(form.value);
  });
  it("supports the existing header, basic, bearer and command credential formats", () => {
    for (const type of ["header", "basic", "bearer", "command"] as const) {
      const result = credentialSubmission("bot", { ...form, type });
      expect(result.destination.auth?.type).toBe(type);
      expect(result.value).toBe(form.value);
    }
  });
  it("rejects non-HTTPS sites, embedded URL credentials and blank values", () => {
    for (const origin of ["http://example.test", "https://user:password@example.test"]) {
      expect(() => credentialSubmission("bot", { ...form, origin })).toThrow();
    }
    expect(() => credentialSubmission("bot", { ...form, value: "" })).toThrow();
  });
});

it("submits cards and contacts in the shared structured value format", () => {
  const card = credentialSubmission(
    "bot",
    { ...form, type: "card", origin: "" },
    { number: "4242 4242 4242 4242", expiry: "8/30", cvc: "123" },
  );
  expect(card.destination).toMatchObject({ origin: "", auth: { type: "card" } });
  expect(JSON.parse(card.value)).toEqual({
    number: "4242424242424242",
    expMonth: 8,
    expYear: 2030,
    cvc: "123",
  });
  expect(JSON.stringify(card.destination)).not.toContain("4242");
  expect(
    JSON.parse(
      credentialSubmission("bot", { ...form, type: "contact", origin: "" }, { city: " Paris " })
        .value,
    ),
  ).toEqual({ city: "Paris" });
});
