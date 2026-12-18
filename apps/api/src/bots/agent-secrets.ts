import { randomUUID } from "node:crypto";
import { ORPCError } from "@orpc/server";
import type { SecretStore } from "@rakazo/adapter-kit";
import { persistPreparedSecret } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import {
  AgentSecretInputSchema,
  commandVariableName,
  commandVariableProblem,
} from "@rakazo/contracts";

import type { PrismaClient } from "@rakazo/db";

import { lockSpaceSettings, Prisma, settingsTarget, withTransactionRetry } from "@rakazo/db";

type AgentSecretDeps = {
  prisma: PrismaClient;
  secrets: SecretStore;
};

type Client = PrismaClient | Prisma.TransactionClient;

const metadata = { id: true, name: true, auth: true, createdAt: true, updatedAt: true } as const;

type Variable = {
  id: string;
  name: string;
  auth: unknown;
  createdAt: Date;
  updatedAt: Date;
};

function isCommand(row: Variable): boolean {
  return Boolean(
    row.auth && typeof row.auth === "object" && "type" in row.auth && row.auth.type === "command",
  );
}

async function vaultScope(client: Client, actor: Actor) {
  return {
    userId: actor.userId,
    spaceId:
      (await settingsTarget(client, actor, "credentials")) === "space" ? actor.spaceId : null,
  };
}

async function lockVault(tx: Prisma.TransactionClient, actor: Actor) {
  await lockSpaceSettings(tx, actor);
  await requireSpaceOwner(tx, actor);
  await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${actor.userId} FOR UPDATE`;
}

function agentSecretDto(row: Variable) {
  return {
    id: row.id,
    name: commandVariableName(row.name),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function requireSpaceOwner(
  prisma: Pick<PrismaClient, "spaceMember">,
  actor: Actor,
): Promise<void> {
  const membership = await prisma.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
    select: { role: true },
  });
  const roles = membership?.role.split(",").map((role) => role.trim());
  if (!roles?.includes("owner")) throw new ORPCError("FORBIDDEN");
}

/** Compatibility API: current apps manage these values in the shared Vault. */
export async function listAgentSecrets(deps: AgentSecretDeps, actor: Actor) {
  await requireSpaceOwner(deps.prisma, actor);
  const rows = await deps.prisma.vaultCredential.findMany({
    where: await vaultScope(deps.prisma, actor),
    select: metadata,
    orderBy: { name: "asc" },
    take: 100,
  });
  return rows
    .filter(
      (row) =>
        isCommand(row) &&
        AgentSecretInputSchema.shape.name.safeParse(commandVariableName(row.name)).success,
    )
    .map(agentSecretDto);
}

export async function putAgentSecret(
  deps: AgentSecretDeps,
  actor: Actor,
  input: { name: string; value: string },
  signal = new AbortController().signal,
) {
  await requireSpaceOwner(deps.prisma, actor);
  const parsed = AgentSecretInputSchema.safeParse(input);
  if (
    !parsed.success ||
    commandVariableProblem(parsed.data.name) ||
    parsed.data.value.includes("\0")
  )
    throw new ORPCError("BAD_REQUEST");
  input = parsed.data;
  if (/\p{Surrogate}/u.test(input.value)) throw new ORPCError("BAD_REQUEST");
  const row = await withTransactionRetry(async () => {
    const initialScope = await vaultScope(deps.prisma, actor);
    const rows = await deps.prisma.vaultCredential.findMany({
      where: initialScope,
      select: metadata,
    });
    const existing = findVariable(rows, input.name);
    const name = existing?.name ?? input.name.toLowerCase();
    const id = existing?.id ?? randomUUID();
    const stored = await deps.secrets.put(
      input.value,
      {
        operationId: id,
        traceId: id,
        spaceId: actor.spaceId,
        userId: actor.userId,
        signal,
      },
      { recordId: id },
    );
    return persistPreparedSecret(deps.prisma, deps.secrets, stored, () =>
      deps.prisma.$transaction(
        async (tx) => {
          await lockVault(tx, actor);
          const scope = await vaultScope(tx, actor);
          if (scope.spaceId !== initialScope.spaceId) retryChangedVariable();
          const currentRows = await tx.vaultCredential.findMany({ where: scope, select: metadata });
          const current = findVariable(currentRows, input.name);
          if (current?.id !== existing?.id) retryChangedVariable();
          if (currentRows.some((row) => row.name === name && !isCommand(row)))
            throw new ORPCError("CONFLICT");
          if (!current && (await tx.vaultCredential.count({ where: scope })) >= 100)
            throw new ORPCError("CONFLICT");
          if (current)
            return tx.vaultCredential.update({
              where: { id: current.id, ...scope },
              data: { ciphertext: stored.ciphertext },
              select: metadata,
            });
          return tx.vaultCredential.create({
            data: {
              id,
              ...scope,
              name,
              origin: "",
              auth: { type: "command" },
              ciphertext: stored.ciphertext,
            },
            select: metadata,
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  });
  return agentSecretDto(row);
}

export async function deleteAgentSecret(
  deps: AgentSecretDeps,
  actor: Actor,
  id: string,
): Promise<{
  ok: true;
}> {
  await requireSpaceOwner(deps.prisma, actor);
  await withTransactionRetry(() =>
    deps.prisma.$transaction(
      async (tx) => {
        await lockVault(tx, actor);
        const scope = await vaultScope(tx, actor);
        let existing = await tx.vaultCredential.findFirst({
          where: { id, ...scope },
          select: metadata,
        });
        if (!existing) {
          // An older client can still hold an agent_secrets id from before migration.
          const legacy = await tx.agentSecret.findFirst({
            where: { id, spaceId: actor.spaceId, createdByUserId: actor.userId },
            select: { secretId: true },
          });
          if (legacy)
            existing = await tx.vaultCredential.findFirst({
              where: { id: legacy.secretId, ...scope },
              select: metadata,
            });
        }
        if (!existing || !isCommand(existing)) throw new ORPCError("NOT_FOUND");
        await tx.vaultCredential.deleteMany({
          where: { id: existing.id, ...scope, auth: { path: ["type"], equals: "command" } },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    ),
  );
  return { ok: true };
}

function findVariable(rows: Variable[], name: string) {
  return rows.find((row) => isCommand(row) && commandVariableName(row.name) === name);
}

function retryChangedVariable(): never {
  throw Object.assign(new Error("Command variable changed while saving; retry"), { code: "P2034" });
}
