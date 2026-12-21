import { describe, expect, it } from "vitest";
import { pageActionAllowed, pageMessage, pageTapStart } from "./mcp-app-gesture";

describe("native MCP app gesture boundary", () => {
  it("requires a recent actual tap, not a stale or future timestamp", () => {
    expect(pageActionAllowed(null, 1000)).toBe(false);
    expect(pageActionAllowed(1000, 1500)).toBe(true);
    expect(pageActionAllowed(1000, 2001)).toBe(false);
    expect(pageActionAllowed(1000, 999)).toBe(false);
  });
  it("invalidates drags, multi-touch and cancelled gestures", () => {
    const point = { pageX: 10, pageY: 20 };
    expect(pageTapStart(point, { pageX: 12, pageY: 23 })).toEqual(point);
    expect(pageTapStart(point, { pageX: 30, pageY: 23 })).toBeNull();
    expect(pageTapStart(point, { ...point, touches: [1, 2] })).toBeNull();
    expect(pageTapStart(null, point)).toBeNull();
  });
  it("ignores malformed or oversized bridge messages", () => {
    expect(pageMessage("not json")).toBeNull();
    expect(pageMessage(" ".repeat(1000001))).toBeNull();
    expect(pageMessage('{"type":"rakazo-app:view"}')).toEqual({ type: "rakazo-app:view" });
  });
});
