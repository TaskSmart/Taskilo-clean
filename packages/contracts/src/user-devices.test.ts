import { describe, expect, it } from "vitest";
import {
  UserDeviceListSchema,
  UserDevicePairRequestSchema,
  UserDevicePairResponseSchema,
  userDeviceOrigin,
} from "./account/user-devices.js";

describe("paired computer contracts", () => {
  it("trims a bounded display name and accepts supported native platforms", () => {
    expect(
      UserDevicePairRequestSchema.parse({ name: "  My computer  ", platform: "darwin" }),
    ).toEqual({ name: "My computer", platform: "darwin" });
    for (const platform of ["win32", "linux"])
      expect(UserDevicePairRequestSchema.safeParse({ name: "工作电脑", platform }).success).toBe(
        true,
      );
  });
  it.each(["", " ", "x".repeat(129), "line\nbreak", "\u0000"])(
    "rejects invalid names %j",
    (name) => {
      expect(UserDevicePairRequestSchema.safeParse({ name, platform: "linux" }).success).toBe(
        false,
      );
    },
  );
  it("rejects unknown fields, platforms, malformed credentials and identifiers", () => {
    expect(UserDevicePairRequestSchema.safeParse({ name: "PC", platform: "android" }).success).toBe(
      false,
    );
    expect(
      UserDevicePairRequestSchema.safeParse({ name: "PC", platform: "linux", token: "injected" })
        .success,
    ).toBe(false);
    const valid = { deviceId: "device_1", userId: "user-1", token: "a".repeat(64) };
    expect(UserDevicePairResponseSchema.parse(valid)).toEqual(valid);
    for (const change of [
      { token: "a".repeat(63) },
      { token: "A".repeat(64) },
      { userId: "../another" },
      { deviceId: "" },
    ])
      expect(UserDevicePairResponseSchema.safeParse({ ...valid, ...change }).success).toBe(false);
  });
  it("bounds list responses without allowing credentials in summaries", () => {
    const device = { deviceId: "device", name: "PC", connected: false };
    expect(UserDeviceListSchema.safeParse({ devices: Array(10).fill(device) }).success).toBe(true);
    expect(UserDeviceListSchema.safeParse({ devices: Array(11).fill(device) }).success).toBe(false);
    expect(
      UserDeviceListSchema.safeParse({ devices: [{ ...device, token: "a".repeat(64) }] }).success,
    ).toBe(false);
  });
  it.each([
    "https://app.example.test",
    "https://APP.example.test/",
    "http://localhost:4000",
    "http://127.0.0.1:4000",
    "http://[::1]:4000",
  ])("accepts secure or local server origins %s", (server) => {
    expect(userDeviceOrigin(server)).toBe(new URL(server).origin);
  });
  it.each([
    "http://example.test",
    "http://192.168.1.2",
    "https://user:password@example.test",
    "https://example.test/app",
    "https://example.test?token=x",
    "https://example.test#fragment",
    "file:///tmp/device",
    "invalid",
  ])("rejects ambiguous credential destinations %s", (server) => {
    expect(userDeviceOrigin(server)).toBeNull();
  });
});
