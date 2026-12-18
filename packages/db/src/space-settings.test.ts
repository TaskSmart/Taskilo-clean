import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "./database/client.js";
import { settingsTarget, setVaultOverride } from "./spaces/space-settings.js";

const actor = {
  userId: "user-1",
  spaceId: "space-1",
  email: "owner@example.test",
  isDeploymentOwner: true,
};
describe("settings scope boundaries", () => {
  it("passes only composite-key fields when resolving an authenticated actor", async () => {
    const client = { spaceSettingOverride: { findUnique: vi.fn(async () => null) } };
    expect(await settingsTarget(client as unknown as PrismaClient, actor, "credentials")).toBe(
      "account",
    );
    expect(client.spaceSettingOverride.findUnique).toHaveBeenCalledWith({
      select: { setting: true },
      where: {
        spaceId_userId_setting: { userId: "user-1", spaceId: "space-1", setting: "credentials" },
      },
    });
  });
  it.each([true, false])(
    "constrains every override write to owner and Space when enabled=%s",
    async (enabled) => {
      const key = { userId: actor.userId, spaceId: actor.spaceId };
      const tx = {
        $queryRaw: vi.fn(async () => [{ locked: 1 }]),
        spaceSettingOverride: {
          findUnique: vi.fn(async () => (enabled ? null : {})),
          create: vi.fn(),
          delete: vi.fn(),
        },
        vaultCredential: { deleteMany: vi.fn() },
      };
      const db = { $transaction: vi.fn(async (fn: (client: unknown) => unknown) => fn(tx)) };
      expect(await setVaultOverride(db as unknown as PrismaClient, actor, enabled)).toBe(
        enabled ? "space" : "account",
      );
      expect(tx.vaultCredential.deleteMany).toHaveBeenCalledWith({ where: key });
      expect(tx.spaceSettingOverride.findUnique).toHaveBeenCalledWith({
        where: { spaceId_userId_setting: { ...key, setting: "credentials" } },
      });
      if (enabled)
        expect(tx.spaceSettingOverride.create).toHaveBeenCalledWith({
          data: { ...key, setting: "credentials" },
        });
      else
        expect(tx.spaceSettingOverride.delete).toHaveBeenCalledWith({
          where: { spaceId_userId_setting: { ...key, setting: "credentials" } },
        });
    },
  );
});
