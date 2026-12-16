import { describe, expect, it } from "vitest";
import { OrganizationNameSchema } from "./spaces/organization.js";

describe("organization names", () => {
  it.each(["  Research  ", "研究团队", "🧪 Lab", "شرکت\u200cنو"])(
    "accepts readable names: %s",
    (name) => {
      expect(OrganizationNameSchema.parse(name)).toBe(name.trim());
    },
  );
  it.each(["", "  ", "\u200b", "\n", "Bad\nname", "...", "🧪", "x".repeat(61)])(
    "rejects blank, unreadable or oversized names: %j",
    (name) => {
      expect(OrganizationNameSchema.safeParse(name).success).toBe(false);
    },
  );
});
