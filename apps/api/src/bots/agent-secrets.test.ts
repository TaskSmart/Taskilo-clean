import { ORPCError } from "@orpc/server";
import type { SecretStore } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { deleteAgentSecret, listAgentSecrets, putAgentSecret } from "./agent-secrets.js";

const actor = {
  userId: "user-1",
  spaceId: "space-1",
  email: "owner@example.test",
  isDeploymentOwner: true,
};
const now = new Date("2026-01-01T00:00:00.000Z");
type Row = {
  id: string;
  userId: string;
  spaceId: string | null;
  name: string;
  auth: { type: string };
  origin?: string;
  ciphertext: string;
  createdAt: Date;
  updatedAt: Date;
};
function fixture(custom = false) {
  const rows: Row[] = [
    {
      id: "vault-1",
      userId: actor.userId,
      spaceId: custom ? actor.spaceId : null,
      name: "acme-token",
      auth: { type: "command" },
      ciphertext: "old-ref",
      createdAt: now,
      updatedAt: now,
    },
  ];
  function matches(row: Row, where: Record<string, unknown>) {
    return Object.entries(where).every(([key, value]) =>
      key === "auth" ? row.auth.type === "command" : row[key as keyof Row] === value,
    );
  }
  const prisma = {
    spaceMember: { findUnique: vi.fn(async () => ({ role: "owner" })) },
    spaceSettingOverride: {
      findUnique: vi.fn(async () => (custom ? { setting: "credentials" } : null)),
    },
    $queryRaw: vi.fn(async () => [{ locked: 1 }]),
    vaultCredential: {
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        rows.filter((row) => matches(row, where)),
      ),
      findFirst: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) =>
          rows.find((row) => matches(row, where)) ?? null,
      ),
      count: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) =>
          rows.filter((row) => matches(row, where)).length,
      ),
      create: vi.fn(async ({ data }: { data: Omit<Row, "createdAt" | "updatedAt"> }) => {
        const row = { ...data, createdAt: now, updatedAt: now };
        rows.push(row);
        return row;
      }),
      update: vi.fn(
        async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
          const row = rows.find((row) => matches(row, where));
          if (!row) throw new Error("Unscoped update");
          Object.assign(row, data);
          return row;
        },
      ),
      deleteMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const index = rows.findIndex((row) => matches(row, where));
        if (index < 0) return { count: 0 };
        rows.splice(index, 1);
        return { count: 1 };
      }),
    },
    agentSecret: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) =>
        where.id === "old-agent-id" ? { secretId: "vault-1" } : null,
      ),
    },
    secret: { count: vi.fn(async () => 0) },
    botSecret: { count: vi.fn(async () => 0) },
    integrationProviderConfig: { count: vi.fn(async () => 0) },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
  };
  let writes = 0;
  const put = vi.fn(async (_value: string, _context: unknown, options?: { recordId?: string }) => ({
    id: options?.recordId ?? "missing-id",
    ciphertext: `prepared-ref-${++writes}`,
  }));
  const remove = vi.fn(async () => undefined);
  return {
    rows,
    prisma,
    put,
    remove,
    deps: { prisma: prisma as never, secrets: { put, delete: remove } as unknown as SecretStore },
  };
}

describe("legacy Space variable API uses the shared Vault", () => {
  it.each([false, true])(
    "lists only the owner's effective command-variable metadata (custom=%s)",
    async (custom) => {
      const f = fixture(custom);
      f.rows.push(
        { ...f.rows[0]!, id: "login", name: "login", auth: { type: "login" } },
        { ...f.rows[0]!, id: "other", userId: "other-user" },
        { ...f.rows[0]!, id: "other-space", spaceId: "another-space" },
      );
      expect(await listAgentSecrets(f.deps, actor)).toEqual([
        {
          id: "vault-1",
          name: "ACME_TOKEN",
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
      ]);
      expect(f.prisma.vaultCredential.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: actor.userId, spaceId: custom ? actor.spaceId : null },
          select: { id: true, name: true, auth: true, createdAt: true, updatedAt: true },
        }),
      );
    },
  );
  it("updates an existing exported name without creating an underscore/hyphen alias", async () => {
    const f = fixture();
    expect(
      await putAgentSecret(f.deps, actor, { name: "ACME_TOKEN", value: "synthetic-value" }),
    ).toMatchObject({ id: "vault-1", name: "ACME_TOKEN" });
    expect(f.put).toHaveBeenCalledWith(
      "synthetic-value",
      expect.objectContaining({ userId: actor.userId, spaceId: actor.spaceId }),
      { recordId: "vault-1" },
    );
    expect(f.prisma.vaultCredential.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "vault-1", userId: actor.userId, spaceId: null } }),
    );
    expect(f.prisma.vaultCredential.create).not.toHaveBeenCalled();
    expect(f.remove).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    "creates a command variable directly in the effective Vault (custom=%s)",
    async (custom) => {
      const f = fixture(custom);
      const result = await putAgentSecret(f.deps, actor, {
        name: "_LEGACY_TOKEN",
        value: "synthetic-value",
      });
      expect(result.name).toBe("_LEGACY_TOKEN");
      expect(f.prisma.vaultCredential.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: actor.userId,
            spaceId: custom ? actor.spaceId : null,
            name: "_legacy_token",
            auth: { type: "command" },
            origin: "",
          }),
        }),
      );
      expect(f.prisma.agentSecret.findFirst).not.toHaveBeenCalled();
    },
  );
  it.each(["PATH", "NODE_OPTIONS", "bad-name", "A".repeat(65)])(
    "rejects an unsafe variable name: %s",
    async (name) => {
      const f = fixture();
      await expect(
        putAgentSecret(f.deps, actor, { name, value: "synthetic-value" }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(f.put).not.toHaveBeenCalled();
    },
  );
  it.each(["", "unsafe\0value", "unpaired\ud800"])(
    "rejects an unusable value without storing it",
    async (value) => {
      const f = fixture();
      await expect(putAgentSecret(f.deps, actor, { name: "TOKEN", value })).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
      expect(f.put).not.toHaveBeenCalled();
    },
  );
  it("does not replace a login item with a command variable", async () => {
    const f = fixture();
    f.rows[0]!.name = "login";
    f.rows[0]!.auth = { type: "login" };
    await expect(
      putAgentSecret(f.deps, actor, { name: "LOGIN", value: "synthetic-value" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.prisma.vaultCredential.update).not.toHaveBeenCalled();
    expect(f.remove).toHaveBeenCalledOnce();
  });
  it("retries against the new scope if the Space changes its override during encryption", async () => {
    const f = fixture(true);
    f.prisma.spaceSettingOverride.findUnique.mockResolvedValueOnce(null);
    await putAgentSecret(f.deps, actor, { name: "NEW_TOKEN", value: "synthetic-value" });
    expect(f.put).toHaveBeenCalledTimes(2);
    expect(f.remove).toHaveBeenCalledOnce();
    expect(f.prisma.vaultCredential.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ spaceId: actor.spaceId }) }),
    );
  });
  it("rechecks owner membership while holding the write lock", async () => {
    const f = fixture();
    f.prisma.spaceMember.findUnique
      .mockResolvedValueOnce({ role: "owner" })
      .mockResolvedValueOnce({ role: "member" });
    await expect(
      putAgentSecret(f.deps, actor, { name: "NEW_TOKEN", value: "synthetic-value" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(f.prisma.vaultCredential.create).not.toHaveBeenCalled();
  });
  it.each(["vault-1", "old-agent-id"])(
    "deletes a scoped command by its current or legacy id: %s",
    async (id) => {
      const f = fixture();
      expect(await deleteAgentSecret(f.deps, actor, id)).toEqual({ ok: true });
      expect(f.prisma.vaultCredential.deleteMany).toHaveBeenCalledWith({
        where: {
          id: "vault-1",
          userId: actor.userId,
          spaceId: null,
          auth: { path: ["type"], equals: "command" },
        },
      });
      if (id === "old-agent-id")
        expect(f.prisma.agentSecret.findFirst).toHaveBeenCalledWith({
          where: { id, spaceId: actor.spaceId, createdByUserId: actor.userId },
          select: { secretId: true },
        });
    },
  );
  it("never deletes another member's command or a login", async () => {
    const f = fixture();
    f.rows[0]!.userId = "other-user";
    await expect(deleteAgentSecret(f.deps, actor, "vault-1")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    f.rows[0]!.userId = actor.userId;
    f.rows[0]!.auth = { type: "login" };
    await expect(deleteAgentSecret(f.deps, actor, "vault-1")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(f.prisma.vaultCredential.deleteMany).not.toHaveBeenCalled();
  });
  it("retains the legacy owner-only API boundary", async () => {
    const f = fixture();
    f.prisma.spaceMember.findUnique.mockResolvedValue({ role: "member" });
    for (const action of [
      () => listAgentSecrets(f.deps, actor),
      () => putAgentSecret(f.deps, actor, { name: "TOKEN", value: "value" }),
      () => deleteAgentSecret(f.deps, actor, "vault-1"),
    ])
      await expect(action()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(f.prisma.vaultCredential.findMany).not.toHaveBeenCalled();
  });
});

describe("agent secrets on the vault", () => {
  function emptyVault(role = "owner") {
    const f = fixture();
    f.rows.length = 0;
    f.prisma.spaceMember.findUnique.mockResolvedValue({ role });
    return f;
  }
  it("saves a variable as a vault command variable that keeps its environment name", async () => {
    const { deps, rows } = emptyVault();
    await expect(
      putAgentSecret(deps, actor, { name: "ACME_TOKEN", value: "fake-acme" }),
    ).resolves.toEqual(expect.objectContaining({ id: expect.any(String), name: "ACME_TOKEN" }));
    expect(rows).toEqual([
      expect.objectContaining({
        userId: "user-1",
        spaceId: null,
        name: "acme_token",
        auth: { type: "command" },
      }),
    ]);
    expect(JSON.stringify(rows)).not.toContain("fake-acme");
    expect(await listAgentSecrets(deps, actor)).toEqual([
      expect.objectContaining({ id: rows[0]!.id, name: "ACME_TOKEN" }),
    ]);
  });
  it("lists only command variables and removes by id", async () => {
    const { deps, rows } = emptyVault();
    await putAgentSecret(deps, actor, { name: "ACME_TOKEN", value: "fake-acme" });
    rows.push({
      id: "login",
      userId: "user-1",
      spaceId: null,
      name: "site",
      origin: "https://login.example.test",
      auth: { type: "login" },
      ciphertext: "unused",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect((await listAgentSecrets(deps, actor)).map((row) => row.name)).toEqual(["ACME_TOKEN"]);
    await expect(deleteAgentSecret(deps, actor, "login")).rejects.toBeInstanceOf(ORPCError);
    await expect(deleteAgentSecret(deps, actor, rows[0]!.id)).resolves.toEqual({ ok: true });
    expect(rows.map((row) => row.name)).toEqual(["site"]);
  });
  it("rejects non-owners", async () => {
    const { deps, rows } = emptyVault("member");
    rows.push({
      id: "acme",
      userId: "user-1",
      spaceId: null,
      name: "acme_token",
      origin: "",
      auth: { type: "command" },
      ciphertext: "unused",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await expect(listAgentSecrets(deps, actor)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      putAgentSecret(deps, actor, { name: "ACME_TOKEN", value: "fake" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(deleteAgentSecret(deps, actor, "acme_token")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(rows).toHaveLength(1);
  });
  it("updates a variable through the vault name that exports it", async () => {
    const { deps, rows } = emptyVault();
    rows.push({
      id: "netbird",
      userId: "user-1",
      spaceId: null,
      name: "netbird-setup-key",
      origin: "",
      auth: { type: "command" },
      ciphertext: "unused",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await expect(
      putAgentSecret(deps, actor, { name: "NETBIRD_SETUP_KEY", value: "fake-rotated" }),
    ).resolves.toEqual(expect.objectContaining({ id: "netbird", name: "NETBIRD_SETUP_KEY" }));
    expect(rows.map((row) => row.name)).toEqual(["netbird-setup-key"]);
    expect(rows[0]!.ciphertext).not.toBe("unused");
  });
  it("refuses a variable named like a saved login, leaving the login as it was", async () => {
    const { deps, rows } = emptyVault();
    const login = {
      id: "login",
      userId: "user-1",
      spaceId: null,
      name: "acme_token",
      origin: "https://login.example.test",
      auth: { type: "login" },
      ciphertext: "unused",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    rows.push({ ...login });
    await expect(
      putAgentSecret(deps, actor, { name: "ACME_TOKEN", value: "fake" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(rows).toEqual([login]);
  });
  it("refuses a variable that starts with a digit", async () => {
    const { deps, rows } = emptyVault();
    await expect(
      putAgentSecret(deps, actor, { name: "1API_TOKEN", value: "fake" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(rows).toEqual([]);
  });
});
