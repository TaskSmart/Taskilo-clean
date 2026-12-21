import { encodeLoginSecret } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  listBotSecrets,
  listVaultItems,
  resolveLoginFill,
  revealBotSecret,
} from "./secrets/bot-secrets.js";
import { EncryptedSecretStore } from "./secrets/secrets.js";

const scope = { userId: "user", spaceId: "space", botId: "bot" };
const secretStore = new EncryptedSecretStore("test-only-login-fields-key");
const fields = [
  { label: "Member ID", value: "member-123", hidden: false },
  { label: "PIN", value: "1234", hidden: true },
];
async function fixture(origin = "https://example.test", otp?: string) {
  const stored = await secretStore.put(
    encodeLoginSecret({ fields, ...(otp ? { otp } : {}) }),
    { ...scope, operationId: "test", traceId: "test", signal: new AbortController().signal },
    { recordId: "login" },
  );
  const row = {
    ...stored,
    userId: scope.userId,
    spaceId: scope.spaceId,
    name: "login",
    origin,
    title: "Members",
    auth: { type: "login" },
  };
  const findFirst = vi.fn(async () => row);
  return {
    prisma: {
      secret: { findFirst: vi.fn(async () => null) },
      spaceSettingOverride: { findUnique: vi.fn(async () => ({ setting: "credentials" })) },
      vaultCredentialLimit: { findMany: vi.fn(async () => []) },
      vaultCredentialBot: { findMany: vi.fn(async () => []) },
      vaultCredential: { findFirst, findMany: vi.fn(async () => [row]) },
    } as unknown as PrismaClient,
    findFirst,
  };
}
afterEach(() => vi.useRealTimers());
describe("saved named login fields", () => {
  it("resolves only an owned field, retaining the saved hidden choice and redactions", async () => {
    const { prisma, findFirst } = await fixture();
    const value = await resolveLoginFill({
      prisma,
      runId: "run",
      secretStore,
      scope,
      name: "login",
      field: " pin ",
    });
    expect(value).toMatchObject({
      text: "1234",
      hidden: true,
      origin: "https://example.test",
      redactions: expect.arrayContaining(["1234", "member-123"]),
    });
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        userId: "user",
        spaceId: "space",
        name: "login",
        policy: { not: "off" },
        OR: [{ limits: { none: { spaceId: "space" } } }, { bots: { some: { botId: "bot" } } }],
      },
    });
    expect(
      await resolveLoginFill({
        prisma,
        secretStore,
        scope,
        runId: "run",
        name: "login",
        field: "missing",
      }),
    ).toMatchObject({ error: expect.stringContaining("Member ID, PIN") });
  });
  it("lists labels and the visible identifier without hidden values or the authenticator key", async () => {
    const otp = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
      { prisma } = await fixture(undefined, otp);
    const listed = await listVaultItems(prisma, secretStore, scope);
    expect(listed[0]?.preview).toEqual({
      username: "member-123",
      loginFields: fields.map(({ label, hidden }) => ({ label, hidden })),
      otp: true,
    });
    const tool = JSON.stringify(await listBotSecrets(prisma, secretStore, scope));
    expect(tool).not.toContain("1234");
    expect(tool).not.toContain(otp);
  });
  it("reveals only the current expiring code and fields, never its key", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(59_000);
    const otp = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
      { prisma } = await fixture(undefined, otp);
    const value = await revealBotSecret({ prisma, secretStore, scope, name: "login" });
    expect(value).toEqual({ fields, code: { value: "287082", endsAt: 60_000 } });
    expect(JSON.stringify(value)).not.toContain(otp);
    const resolved = await resolveLoginFill({
      prisma,
      runId: "run",
      secretStore,
      scope,
      name: "login",
      field: "PIN",
    });
    expect(resolved).toMatchObject({ redactions: expect.arrayContaining([otp]) });
  });
  it("rejects an HTTP origin before decrypting any named field", async () => {
    const { prisma } = await fixture("http://127.0.0.1"),
      load = vi.fn();
    expect(
      await resolveLoginFill({
        prisma,
        runId: "run",
        secretStore: { load } as unknown as EncryptedSecretStore,
        scope,
        name: "login",
        field: "PIN",
      }),
    ).toHaveProperty("error");
    expect(load).not.toHaveBeenCalled();
  });
});
