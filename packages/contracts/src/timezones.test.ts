import { describe, expect, it } from "vitest";
import { TimeZoneSchema } from "./account/preferences.js";
import { sameTimeZone, timezoneOptions } from "./timezones.js";

describe("account timezones", () => {
  it.each(["UTC", "Europe/Berlin", "Asia/Kolkata", "America/New_York"])("accepts %s", (zone) =>
    expect(TimeZoneSchema.parse(zone)).toBe(zone),
  );
  it.each(["", "+03:00", "-0400", "Mars/Olympus", "A".repeat(65)])("rejects %s", (zone) =>
    expect(TimeZoneSchema.safeParse(zone).success).toBe(false),
  );
  it("preserves a selected alias and includes UTC", () => {
    expect(timezoneOptions("Asia/Calcutta")).toEqual(
      expect.arrayContaining(["UTC", "Asia/Calcutta"]),
    );
    expect(sameTimeZone("Asia/Kolkata", "Asia/Calcutta")).toBe(true);
    expect(sameTimeZone("UTC", "Europe/Berlin")).toBe(false);
  });
});
