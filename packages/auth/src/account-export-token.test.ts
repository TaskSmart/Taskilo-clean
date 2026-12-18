import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACCOUNT_EXPORT_TOKEN_MS,
  ACCOUNT_EXPORT_TOKEN_PREFIX,
  consumeAccountExportToken,
  issueAccountExportToken,
} from "./account-export-token.js";

afterEach(() => {
  vi.useRealTimers();
});
function fixture() {
  const rows = new Map<string, { value: string; expiresAt: Date }>();
  const adapter = {
    createVerificationValue: vi.fn(
      async (row: { identifier: string; value: string; expiresAt: Date }) => {
        rows.set(row.identifier, row);
      },
    ),
    consumeVerificationValue: vi.fn(async (id: string) => {
      const row = rows.get(id);
      rows.delete(id);
      return row ?? null;
    }),
  };
  return { rows, adapter };
}
describe("account download tokens", () => {
  it("stores only a digest, keeps the user binding and expires after one minute", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-15T10:00:00Z"));
    const f = fixture();
    const token = await issueAccountExportToken(f.adapter, "viewer");
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [id, row] = [...f.rows.entries()][0]!;
    expect(id).toBe(ACCOUNT_EXPORT_TOKEN_PREFIX + createHash("sha256").update(token).digest("hex"));
    expect(id).not.toContain(token);
    expect(row.value).toBe("viewer");
    expect(row.expiresAt.getTime()).toBe(Date.now() + ACCOUNT_EXPORT_TOKEN_MS);
  });
  it("issues distinct tokens and consumes each only once under concurrent use", async () => {
    const f = fixture();
    const a = await issueAccountExportToken(f.adapter, "a"),
      b = await issueAccountExportToken(f.adapter, "b");
    expect(a).not.toBe(b);
    expect(
      await Promise.all([
        consumeAccountExportToken(f.adapter, a),
        consumeAccountExportToken(f.adapter, a),
      ]),
    ).toEqual(["a", null]);
    expect(await consumeAccountExportToken(f.adapter, b)).toBe("b");
  });
  it("rejects and consumes expired tokens", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const token = await issueAccountExportToken(f.adapter, "viewer");
    vi.advanceTimersByTime(ACCOUNT_EXPORT_TOKEN_MS);
    expect(await consumeAccountExportToken(f.adapter, token)).toBeNull();
    expect(f.rows.size).toBe(0);
  });
  it.each(["", "short", "x".repeat(44), "!".repeat(43)])(
    "rejects malformed input without a storage lookup (%s)",
    async (token) => {
      const f = fixture();
      expect(await consumeAccountExportToken(f.adapter, token)).toBeNull();
      expect(f.adapter.consumeVerificationValue).not.toHaveBeenCalled();
    },
  );
});
