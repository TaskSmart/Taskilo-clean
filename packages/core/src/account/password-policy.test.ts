import { expect, it } from "vitest";
import { passwordStrength } from "./password-policy.js";

it("does not reward keyboard runs padded with numbers or punctuation", () => {
  expect(passwordStrength("Qwertyuiop123456!", "reader@example.test")).toBe("weak");
});

it("estimates strength locally without treating predictable length as strength", () => {
  const email = "reader@example.test";
  expect(passwordStrength("A1!bird", email)).toBe("weak");
  expect(passwordStrength("Password123456!", email)).toBe("weak");
  expect(passwordStrength("Reader-2026-Signup", email)).toBe("weak");
  expect(passwordStrength("owl-pebble-owl-pebble-", email)).toBe("weak");
  expect(passwordStrength("Fog&Maple7", email)).toBe("medium");
  expect(passwordStrength("jasmine velvet orchard", email)).toBe("strong");
});
