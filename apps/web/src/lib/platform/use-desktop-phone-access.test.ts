import { TASKILO_STAGING_ORIGIN } from "@rakazo/contracts";
import { expect, it } from "vitest";
import { browserPhoneAccess } from "./use-desktop-phone-access";

it("keeps Mobile Connect visible on loopback without advertising loopback to a phone", () => {
  expect(browserPhoneAccess("http://127.0.0.1:5173", true)).toMatchObject({
    mode: "off",
    reachableOrigin: null,
  });
});

it("uses the configured HTTPS proxy on loopback", () => {
  const proxy = "https://desktop.example.test";
  expect(browserPhoneAccess("http://localhost:5173", true, proxy)?.reachableOrigin).toBe(proxy);
});

it("does not let a proxy override the signed-in hosted address", () => {
  const origin = "https://web.example.test";
  expect(browserPhoneAccess(origin, true, "https://other.example.test")?.reachableOrigin).toBe(
    origin,
  );
});

it("refuses insecure nonlocal web sessions even with a configured proxy", () => {
  expect(
    browserPhoneAccess("http://192.168.1.20", true, "https://desktop.example.test"),
  ).toBeNull();
});

it("pairs with staging only from a staging session", () => {
  expect(
    browserPhoneAccess("http://localhost:5173", true, TASKILO_STAGING_ORIGIN)?.reachableOrigin,
  ).toBeNull();
  expect(browserPhoneAccess(TASKILO_STAGING_ORIGIN, true)?.reachableOrigin).toBe(
    TASKILO_STAGING_ORIGIN,
  );
});
