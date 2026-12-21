import { describe, expect, it } from "vitest";
import {
  parseServerHeaders,
  serverHeadersForOrigin,
  serverHeadersFromRows,
} from "./server-headers.js";

describe("server access headers", () => {
  it("preserves credential bytes and trims names", () => {
    expect(
      serverHeadersFromRows([
        { name: " X-Access-Key ", value: " fake value " },
        { name: "", value: "" },
      ]),
    ).toEqual({ "X-Access-Key": " fake value " });
  });
  it.each([
    "authorization",
    "Origin",
    "Cookie",
    "x-rakazo-space-id",
    "X-Taskilo-Session",
    "x-forwarded-host",
    "Content-Length",
    "sec-fetch-site",
  ])("rejects reserved %s", (name) => {
    expect(parseServerHeaders({ [name]: "fake" })).toBeNull();
  });
  it("rejects duplicates, excessive rows, control characters and incomplete rows without echoing values", () => {
    expect(parseServerHeaders({ "X-Key": "fake", "x-key": "other" })).toBeNull();
    expect(parseServerHeaders({ "X-Key": "fake\r\nInjected: value" })).toBeNull();
    expect(
      parseServerHeaders(
        Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`x-${i}`, "fake"])),
      ),
    ).toBeNull();
    expect(() => serverHeadersFromRows([{ name: "", value: "fake-secret" }])).toThrow(
      "Invalid custom headers",
    );
  });
  it("limits credentials to the exact encrypted origin or HTTP loopback", () => {
    const headers = { "X-Access": "fake" };
    expect(
      serverHeadersForOrigin("https://app.example.com/rpc/me", "https://app.example.com", headers),
    ).toEqual(headers);
    expect(
      serverHeadersForOrigin("wss://app.example.com/socket", "https://app.example.com", headers),
    ).toEqual(headers);
    expect(
      serverHeadersForOrigin("ws://app.example.com/socket", "https://app.example.com", headers),
    ).toEqual({});
    for (const target of [
      "https://other.example.com",
      "https://app.example.com:444",
      "http://app.example.com",
    ])
      expect(serverHeadersForOrigin(target, "https://app.example.com", headers)).toEqual({});
    for (const base of [
      "http://192.168.1.8",
      "http://app.example.com",
      "https://user:fake@app.example.com",
    ])
      expect(serverHeadersForOrigin(base, base, headers)).toEqual({});
    expect(
      serverHeadersForOrigin("http://127.0.0.1:3100/rpc/me", "http://127.0.0.1:3100", headers),
    ).toEqual(headers);
  });
});
