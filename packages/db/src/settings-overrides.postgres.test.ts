import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  findAutoReviewPreference,
  listApprovalRules,
  removeApprovalRule,
  saveApprovalRule,
  saveAutoReviewPreference,
} from "./bots/approval-settings.js";
import type { PrismaClient } from "./database/client.js";
import { createDb } from "./database/client.js";
import { withTransactionRetry } from "./database/transaction-retry.js";
import {
  findDefaultVoiceCredential,
  findVoiceCredential,
  saveAppliedVoicePreference,
  selectSpaceVoicePreference,
} from "./models/voice-credentials.js";
import { setSpaceSettingOverride, settingsTarget } from "./spaces/space-settings.js";

const databaseUrl = process.env.TASKILO_SETTINGS_TEST_DATABASE_URL;
if (databaseUrl) {
  const parsed = new URL(databaseUrl);
  if (
    !["localhost", "127.0.0.1"].includes(parsed.hostname) ||
    !parsed.pathname.startsWith("/taskilo_settings_")
  )
    throw new Error("Requires a disposable local taskilo_settings_* database");
}

(databaseUrl ? describe : describe.skip)(
  "account settings override transitions (PostgreSQL)",
  () => {
    const suffix = `${process.pid}-${Date.now()}`;
    const userId = `settings-owner-${suffix}`;
    const otherUserId = `settings-other-${suffix}`;
    const organizationId = `settings-org-${suffix}`;
    const spaceId = `settings-space-${suffix}`;
    const otherSpaceId = `settings-other-space-${suffix}`;
    const credentialId = `settings-voice-${suffix}`;
    const scope = { userId, spaceId };
    let prisma: PrismaClient;
    let close: () => Promise<void>;

    beforeAll(async () => {
      const db = createDb(databaseUrl!);
      prisma = db.prisma;
      close = async () => {
        await prisma.$disconnect();
        await db.pool.end();
      };
      const createdAt = new Date();
      await prisma.user.createMany({
        data: [userId, otherUserId].map((id) => ({
          id,
          name: "Settings fixture",
          email: `${id}@example.test`,
          emailVerified: true,
        })),
      });
      await prisma.organization.create({
        data: {
          id: organizationId,
          name: "Settings fixture",
          slug: organizationId,
          createdAt,
        },
      });
      await prisma.member.createMany({
        data: [userId, otherUserId].map((id) => ({
          id: `${id}-member`,
          organizationId,
          userId: id,
          role: "owner",
          createdAt,
        })),
      });
      for (const id of [spaceId, otherSpaceId]) {
        await prisma.space.create({
          data: { id, organizationId, name: id, createdByUserId: userId },
        });
        await prisma.spaceMember.createMany({
          data: [userId, otherUserId].map((owner) => ({
            id: `${id}-${owner}`,
            spaceId: id,
            organizationId,
            userId: owner,
            createdAt,
          })),
        });
      }
      await prisma.secret.create({
        data: {
          id: credentialId,
          userId,
          kind: "voice",
          ciphertext: "fixture-ciphertext",
        },
      });
      await prisma.userVoiceCredential.create({
        data: {
          id: credentialId,
          userId,
          provider: "fixture",
          secretId: credentialId,
        },
      });
    });

    beforeEach(async () => {
      await prisma.spaceSettingOverride.deleteMany({ where: { userId } });
      await prisma.spaceVoicePreference.deleteMany({ where: { userId } });
      await prisma.userVoicePreference.deleteMany({ where: { userId } });
      await prisma.actionApprovalRule.deleteMany({ where: { createdByUserId: userId } });
      await prisma.userActionApprovalRule.deleteMany({ where: { userId } });
      await prisma.actionAutoReviewPreference.deleteMany({ where: { userId } });
      await prisma.userActionAutoReviewPreference.deleteMany({ where: { userId } });
      await prisma.vaultCredential.deleteMany({ where: { userId } });
    });

    afterAll(async () => {
      if (!prisma) return;
      await prisma.organization.deleteMany({ where: { id: organizationId } });
      await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
      await close();
    });

    it("copies the exact voice configuration once and discards it when the override ends", async () => {
      await prisma.userVoicePreference.create({
        data: {
          userId,
          credentialId,
          voiceId: "voice|variant",
          speechModel: "speech|variant",
          isDefault: true,
        },
      });
      await setSpaceSettingOverride(prisma, scope, "voice", true);
      const key = { spaceId_userId_credentialId: { ...scope, credentialId } };
      expect(await prisma.spaceVoicePreference.findUnique({ where: key })).toMatchObject({
        ...scope,
        credentialId,
        voiceId: "voice|variant",
        speechModel: "speech|variant",
        isDefault: true,
      });
      await prisma.spaceVoicePreference.update({ where: key, data: { voiceId: "space-voice" } });
      await prisma.userVoicePreference.update({
        where: { userId_credentialId: { userId, credentialId } },
        data: { voiceId: "account-voice" },
      });
      await setSpaceSettingOverride(prisma, scope, "voice", true);
      expect((await prisma.spaceVoicePreference.findUnique({ where: key }))?.voiceId).toBe(
        "space-voice",
      );
      expect(await settingsTarget(prisma, { userId, spaceId: otherSpaceId }, "voice")).toBe(
        "account",
      );
      await setSpaceSettingOverride(prisma, scope, "voice", false);
      expect(await prisma.spaceVoicePreference.count({ where: scope })).toBe(0);
      expect(
        (
          await prisma.userVoicePreference.findUnique({
            where: { userId_credentialId: { userId, credentialId } },
          })
        )?.voiceId,
      ).toBe("account-voice");
    });

    it("uses account voice defaults across Spaces and keeps overridden voice/model choices independent", async () => {
      await prisma.$transaction((tx) =>
        selectSpaceVoicePreference(tx, scope, credentialId, "account-voice", "s1"),
      );
      expect(
        await findDefaultVoiceCredential(prisma, { userId, spaceId: otherSpaceId }),
      ).toMatchObject({ id: credentialId, voiceId: "account-voice", speechModel: "s1" });
      await setSpaceSettingOverride(prisma, scope, "voice", true);
      await prisma.$transaction((tx) =>
        selectSpaceVoicePreference(tx, scope, credentialId, "space-voice", "s2"),
      );
      expect(await findDefaultVoiceCredential(prisma, scope)).toMatchObject({
        voiceId: "space-voice",
        speechModel: "s2",
      });
      expect(
        await findDefaultVoiceCredential(prisma, { userId, spaceId: otherSpaceId }),
      ).toMatchObject({ voiceId: "account-voice", speechModel: "s1" });
      await prisma.$transaction((tx) =>
        saveAppliedVoicePreference(tx, { userId, spaceId: otherSpaceId }, credentialId, {
          speechModel: null,
        }),
      );
      expect(await findDefaultVoiceCredential(prisma, scope)).toMatchObject({
        voiceId: "space-voice",
        speechModel: "s2",
      });
      await setSpaceSettingOverride(prisma, scope, "voice", false);
      expect(await findDefaultVoiceCredential(prisma, scope)).toMatchObject({
        voiceId: "account-voice",
        speechModel: "",
      });
    });

    it("does not use or save another member's voice connection", async () => {
      await expect(
        prisma.$transaction((tx) =>
          selectSpaceVoicePreference(tx, { userId: otherUserId, spaceId }, credentialId, "foreign"),
        ),
      ).rejects.toThrow("Voice connection not found");
      expect(
        await findVoiceCredential(prisma, { userId: otherUserId, spaceId }, "fixture"),
      ).toBeNull();
      expect(await prisma.userVoicePreference.count({ where: { userId: otherUserId } })).toBe(0);
      await expect(
        prisma.$transaction((tx) =>
          selectSpaceVoicePreference(
            tx,
            { userId, spaceId: "not-a-member" },
            credentialId,
            "foreign",
          ),
        ),
      ).rejects.toThrow("Space membership not found");
    });

    it("serializes a voice save with an override transition without losing the save", async () => {
      await prisma.$transaction((tx) =>
        selectSpaceVoicePreference(tx, scope, credentialId, "before"),
      );
      await Promise.all([
        setSpaceSettingOverride(prisma, scope, "voice", true),
        withTransactionRetry(() =>
          prisma.$transaction((tx) => selectSpaceVoicePreference(tx, scope, credentialId, "saved")),
        ),
      ]);
      expect(await findDefaultVoiceCredential(prisma, scope)).toMatchObject({ voiceId: "saved" });
      expect(["before", "saved"]).toContain(
        (await findDefaultVoiceCredential(prisma, { userId, spaceId: otherSpaceId }))?.voiceId,
      );
      expect(await prisma.spaceVoicePreference.count({ where: scope })).toBe(1);
    });

    it("copies confirmation rules and checker flags without changing another member or Space", async () => {
      await prisma.userActionApprovalRule.create({
        data: {
          userId,
          effect: "allow",
          matchKind: "tool",
          matchValue: "fixture_tool",
        },
      });
      await prisma.userActionAutoReviewPreference.create({
        data: {
          userId,
          enabled: true,
          skipApprovals: true,
        },
      });
      const peer = await prisma.actionApprovalRule.create({
        data: {
          spaceId,
          createdByUserId: otherUserId,
          effect: "deny",
          matchKind: "tool",
          matchValue: "peer_tool",
        },
      });
      await setSpaceSettingOverride(prisma, scope, "confirmations", true);
      expect(
        await prisma.actionApprovalRule.findMany({
          where: { spaceId, createdByUserId: userId },
          select: { effect: true, matchKind: true, matchValue: true },
        }),
      ).toEqual([{ effect: "allow", matchKind: "tool", matchValue: "fixture_tool" }]);
      expect(
        await prisma.actionAutoReviewPreference.findUnique({
          where: { spaceId_userId: scope },
        }),
      ).toMatchObject({ enabled: true, skipApprovals: true });
      expect(await prisma.actionApprovalRule.count({ where: { spaceId: otherSpaceId } })).toBe(0);
      await setSpaceSettingOverride(prisma, scope, "confirmations", false);
      expect(
        await prisma.actionApprovalRule.count({ where: { spaceId, createdByUserId: userId } }),
      ).toBe(0);
      expect(
        await prisma.actionAutoReviewPreference.findUnique({ where: { spaceId_userId: scope } }),
      ).toBeNull();
      expect(await prisma.actionApprovalRule.findUnique({ where: { id: peer.id } })).toMatchObject({
        matchValue: "peer_tool",
      });
      expect(await prisma.userActionApprovalRule.count({ where: { userId } })).toBe(1);
      await prisma.actionApprovalRule.delete({ where: { id: peer.id } });
    });

    it("applies account confirmation rules and keeps a Space override independent", async () => {
      const rule = { effect: "always_allow", matchKind: "tool", matchValue: "send_email" };
      await prisma.$transaction((tx) => saveApprovalRule(tx, scope, rule));
      expect(await listApprovalRules(prisma, { userId, spaceId: otherSpaceId })).toMatchObject([
        rule,
      ]);
      await setSpaceSettingOverride(prisma, scope, "confirmations", true);
      await prisma.$transaction((tx) =>
        saveApprovalRule(
          tx,
          { userId, spaceId: otherSpaceId },
          { ...rule, effect: "require_approval", matchValue: "SEND_EMAIL" },
        ),
      );
      expect(await listApprovalRules(prisma, scope)).toMatchObject([rule]);
      expect(await listApprovalRules(prisma, { userId, spaceId: otherSpaceId })).toMatchObject([
        { effect: "require_approval", matchValue: "SEND_EMAIL" },
      ]);
      await setSpaceSettingOverride(prisma, scope, "confirmations", false);
      expect(await listApprovalRules(prisma, scope)).toMatchObject([
        { effect: "require_approval" },
      ]);
      expect(await prisma.userActionApprovalRule.count({ where: { userId } })).toBe(1);
    });

    it("normalizes site rules and preserves each owner's account and Space copy", async () => {
      await prisma.$transaction((tx) =>
        saveApprovalRule(tx, scope, {
          effect: "always_allow",
          matchKind: "site",
          matchValue: "DOCS.Alice.github.io.",
        }),
      );
      expect(await listApprovalRules(prisma, scope)).toMatchObject([
        { matchKind: "site", matchValue: "alice.github.io", effect: "always_allow" },
      ]);
      expect(await listApprovalRules(prisma, { userId: otherUserId, spaceId })).toEqual([]);
      await setSpaceSettingOverride(prisma, scope, "confirmations", true);
      await prisma.$transaction((tx) =>
        saveApprovalRule(tx, scope, {
          effect: "deny",
          matchKind: "site",
          matchValue: "alice.github.io",
        }),
      );
      expect(await listApprovalRules(prisma, scope)).toMatchObject([
        { effect: "deny", matchValue: "alice.github.io" },
      ]);
      expect(await listApprovalRules(prisma, { userId, spaceId: otherSpaceId })).toMatchObject([
        { effect: "always_allow" },
      ]);
      await expect(
        prisma.$transaction((tx) =>
          saveApprovalRule(tx, scope, {
            effect: "always_allow",
            matchKind: "site",
            matchValue: "example.com?leak=x",
          }),
        ),
      ).rejects.toThrow("hostname");
      expect(await listApprovalRules(prisma, scope)).toMatchObject([
        { effect: "deny", matchValue: "alice.github.io" },
      ]);
    });

    it("keeps auto-review choices scoped while partial saves preserve the bypass flag", async () => {
      const defaults = { enabled: false, skipApprovals: false };
      await prisma.$transaction((tx) =>
        saveAutoReviewPreference(tx, scope, { enabled: true }, defaults),
      );
      await setSpaceSettingOverride(prisma, scope, "confirmations", true);
      await prisma.$transaction((tx) =>
        saveAutoReviewPreference(
          tx,
          { userId, spaceId: otherSpaceId },
          { enabled: false },
          defaults,
        ),
      );
      expect(await findAutoReviewPreference(prisma, scope)).toEqual({
        enabled: true,
        skipApprovals: false,
      });
      expect(await findAutoReviewPreference(prisma, { userId, spaceId: otherSpaceId })).toEqual(
        defaults,
      );
      await setSpaceSettingOverride(prisma, scope, "confirmations", false);
      expect(await findAutoReviewPreference(prisma, scope)).toEqual(defaults);
    });

    it("serializes same-match rule replacement across Spaces and prevents cross-owner removal", async () => {
      const other = { userId, spaceId: otherSpaceId };
      await Promise.all([
        withTransactionRetry(() =>
          prisma.$transaction((tx) =>
            saveApprovalRule(tx, scope, {
              effect: "always_allow",
              matchKind: "tool",
              matchValue: "send_email",
            }),
          ),
        ),
        withTransactionRetry(() =>
          prisma.$transaction((tx) =>
            saveApprovalRule(tx, other, {
              effect: "require_approval",
              matchKind: "tool",
              matchValue: "SEND_EMAIL",
            }),
          ),
        ),
      ]);
      const rules = await listApprovalRules(prisma, scope);
      expect(rules).toHaveLength(1);
      await prisma.$transaction((tx) =>
        removeApprovalRule(tx, { userId: otherUserId, spaceId }, rules[0]!.id),
      );
      expect(await listApprovalRules(prisma, scope)).toHaveLength(1);
      await expect(
        prisma.$transaction((tx) =>
          saveApprovalRule(
            tx,
            { userId, spaceId: "missing" },
            { effect: "always_allow", matchKind: "tool", matchValue: "send" },
          ),
        ),
      ).rejects.toThrow("Space membership not found");
    });

    it("starts a Space Vault empty and only deletes that Space's credentials when ended", async () => {
      const accountId = `account-vault-${suffix}`;
      const otherId = `other-vault-${suffix}`;
      const localId = `local-vault-${suffix}`;
      const item = {
        userId,
        name: "fixture",
        origin: "https://example.test",
        auth: {},
        ciphertext: "encrypted-fixture",
      };
      await prisma.vaultCredential.createMany({
        data: [
          { ...item, id: accountId, spaceId: null },
          { ...item, id: otherId, spaceId: otherSpaceId },
        ],
      });
      await setSpaceSettingOverride(prisma, scope, "credentials", true);
      expect(await prisma.vaultCredential.count({ where: scope })).toBe(0);
      await prisma.vaultCredential.create({ data: { ...item, id: localId, spaceId } });
      await setSpaceSettingOverride(prisma, scope, "credentials", true);
      expect(await prisma.vaultCredential.findUnique({ where: { id: localId } })).not.toBeNull();
      await setSpaceSettingOverride(prisma, scope, "credentials", false);
      expect(await prisma.vaultCredential.findUnique({ where: { id: localId } })).toBeNull();
      expect(
        await prisma.vaultCredential.count({ where: { id: { in: [accountId, otherId] } } }),
      ).toBe(2);
    });
    it("retains explicit confirmation modes and blocking rules through account/Space transitions", async () => {
      const defaults = { enabled: false, skipApprovals: false };
      for (const preference of [
        { enabled: false, skipApprovals: false },
        { enabled: true, skipApprovals: false },
        { enabled: false, skipApprovals: true },
      ]) {
        await prisma.$transaction((tx) =>
          saveAutoReviewPreference(tx, scope, preference, defaults),
        );
        expect(await findAutoReviewPreference(prisma, scope)).toEqual(preference);
      }
      await prisma.$transaction((tx) =>
        saveApprovalRule(tx, scope, { effect: "deny", matchKind: "connector", matchValue: "demo" }),
      );
      await setSpaceSettingOverride(prisma, scope, "confirmations", true);
      expect(await listApprovalRules(prisma, scope)).toMatchObject([
        { effect: "deny", matchKind: "connector", matchValue: "demo" },
      ]);
      await prisma.$transaction((tx) =>
        saveAutoReviewPreference(tx, scope, { enabled: true, skipApprovals: false }, defaults),
      );
      expect(await findAutoReviewPreference(prisma, { userId, spaceId: otherSpaceId })).toEqual({
        enabled: false,
        skipApprovals: true,
      });
      expect(await listApprovalRules(prisma, { userId: otherUserId, spaceId })).toEqual([]);
      await setSpaceSettingOverride(prisma, scope, "confirmations", false);
      expect(await findAutoReviewPreference(prisma, scope)).toEqual({
        enabled: false,
        skipApprovals: true,
      });
      expect(await listApprovalRules(prisma, scope)).toMatchObject([
        { effect: "deny", matchValue: "demo" },
      ]);
    });
  },
);
