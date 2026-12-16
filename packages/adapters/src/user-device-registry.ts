import { createHash, randomBytes } from "node:crypto";
import type {
  UserDevicePairRequest,
  UserDevicePairResponse,
  UserDeviceSummary,
} from "@rakazo/contracts";
import { USER_DEVICE_LIMIT, UserDevicePairRequestSchema } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { recordSecurityEvent, runAsSystem } from "@rakazo/db";

export function createUserDeviceToken(): string {
  return randomBytes(32).toString("hex");
}
export function hashUserDeviceToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
export function userDeviceBearer(header: string | null | undefined): string | null {
  return /^Bearer ([a-f0-9]{64})$/.exec(header ?? "")?.[1] ?? null;
}
export class UserDeviceError extends Error {
  constructor(
    readonly code: "unauthorized" | "not_found" | "device_limit",
    readonly status: 401 | 404 | 409,
  ) {
    super(code);
    this.name = "UserDeviceError";
  }
}
export interface UserDeviceSession {
  userId: string;
  sessionId: string;
}
export interface AuthenticatedUserDevice extends UserDeviceSession {
  id: string;
  name: string;
  platform: string;
}
export type UserDeviceRevokeReason = "owner" | "device" | "session" | "account";
const select = { id: true, userId: true, sessionId: true, name: true, platform: true } as const;
const CONNECTION_FRESH_MS = 75_000;
type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

/** One account lock serializes pairing limits, revocation and session replacement across processes. */
async function lock(tx: Tx, userId: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`user-devices:${userId}`}, 0))::text`;
}

export class UserDeviceRegistry {
  private readonly listeners = new Set<
    (deviceId: string, reason: UserDeviceRevokeReason) => void | Promise<void>
  >();
  constructor(
    private readonly prisma: PrismaClient,
    private readonly now: () => Date = () => new Date(),
  ) {}
  onRevoked(listener: (deviceId: string, reason: UserDeviceRevokeReason) => void | Promise<void>) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private async notify(userId: string, ids: string[], reason: UserDeviceRevokeReason) {
    for (const id of ids) {
      for (const listener of this.listeners) {
        try {
          await listener(id, reason);
        } catch {
          /* A socket listener cannot undo committed revocation. */
        }
      }
      await recordSecurityEvent({
        type: "device.revoked",
        userId,
        metadata: { deviceId: id, by: reason },
      });
    }
  }
  private live(tx: Pick<Tx, "session">, session: UserDeviceSession) {
    return tx.session.findFirst({
      where: { id: session.sessionId, userId: session.userId, expiresAt: { gt: this.now() } },
      select: { id: true },
    });
  }
  async pair(
    session: UserDeviceSession,
    raw: UserDevicePairRequest,
  ): Promise<UserDevicePairResponse> {
    const input = UserDevicePairRequestSchema.parse(raw),
      token = createUserDeviceToken();
    const device = await runAsSystem("pair a native computer", () =>
      this.prisma.$transaction(async (tx) => {
        await lock(tx, session.userId);
        if (!(await this.live(tx, session))) throw new UserDeviceError("unauthorized", 401);
        // Expired credentials cannot consume all pairing slots forever.
        const active = await tx.userDevice.findMany({
          where: { userId: session.userId, revokedAt: null },
          select: { id: true, sessionId: true },
        });
        const sessions = await tx.session.findMany({
          where: {
            id: { in: active.flatMap((device) => (device.sessionId ? [device.sessionId] : [])) },
            userId: session.userId,
            expiresAt: { gt: this.now() },
          },
          select: { id: true },
        });
        const live = new Set(sessions.map((session) => session.id));
        const ended = active
          .filter((device) => !device.sessionId || !live.has(device.sessionId))
          .map((device) => device.id);
        if (ended.length) {
          await tx.userDevice.updateMany({
            where: { id: { in: ended } },
            data: { revokedAt: this.now(), revokedBy: "session" },
          });
          await tx.userDeviceConnection.deleteMany({ where: { deviceId: { in: ended } } });
        }
        if (active.length - ended.length >= USER_DEVICE_LIMIT)
          throw new UserDeviceError("device_limit", 409);
        const paired = await tx.userDevice.create({
          data: { ...input, ...session, tokenHash: hashUserDeviceToken(token) },
          select: { id: true },
        });
        return { id: paired.id, ended };
      }),
    );
    await this.notify(session.userId, device.ended, "session");
    // The sign-out hook and this recheck close both sides of pairing racing session deletion.
    if (!(await this.sessionIsLive(session))) {
      await this.revoke(session.userId, device.id, "session");
      throw new UserDeviceError("unauthorized", 401);
    }
    await recordSecurityEvent({
      type: "device.paired",
      userId: session.userId,
      metadata: { deviceId: device.id, platform: input.platform },
    });
    return { deviceId: device.id, userId: session.userId, token };
  }
  async sessionIsLive(session: UserDeviceSession): Promise<boolean> {
    return !!(await runAsSystem("verify native computer sign-in", () =>
      this.live(this.prisma, session),
    ));
  }
  async authenticate(header: string | null | undefined): Promise<AuthenticatedUserDevice | null> {
    const token = userDeviceBearer(header);
    if (!token) return null;
    const device = await runAsSystem("authenticate a native computer", () =>
      this.prisma.userDevice.findFirst({
        where: { tokenHash: hashUserDeviceToken(token), revokedAt: null },
        select,
      }),
    );
    if (!device?.sessionId) return null;
    const authenticated = { ...device, sessionId: device.sessionId };
    if (await this.sessionIsLive(authenticated)) return authenticated;
    await this.revoke(device.userId, device.id, "session");
    return null;
  }
  /** Dispatchers must call this immediately before sending work, including on an existing socket. */
  async isAuthorized(device: AuthenticatedUserDevice): Promise<boolean> {
    const current = await runAsSystem("recheck connected computer authority", () =>
      this.prisma.userDevice.findFirst({
        where: { id: device.id, userId: device.userId, revokedAt: null },
        select,
      }),
    );
    return (
      !!current?.sessionId &&
      (await this.sessionIsLive({ ...current, sessionId: current.sessionId }))
    );
  }
  /** Removing every pairing makes earlier Space allowances ineligible after pairing again. */
  async pairedSince(userId: string): Promise<Date | null> {
    await this.releaseSignedOut(userId);
    return runAsSystem("find current native computer pairing epoch", async () => {
      const row = await this.prisma.userDevice.findFirst({
        where: { userId, revokedAt: null },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { createdAt: true },
      });
      return row?.createdAt ?? null;
    });
  }
  async list(session: UserDeviceSession): Promise<UserDeviceSummary[]> {
    if (!(await this.sessionIsLive(session))) throw new UserDeviceError("unauthorized", 401);
    await this.releaseSignedOut(session.userId);
    return runAsSystem("list owned native computers", async () => {
      const devices = await this.prisma.userDevice.findMany({
        where: { userId: session.userId, revokedAt: null },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: USER_DEVICE_LIMIT,
        select: {
          id: true,
          name: true,
          connections: {
            where: { heartbeatAt: { gt: new Date(this.now().getTime() - CONNECTION_FRESH_MS) } },
            select: { connectionId: true },
          },
        },
      });
      return devices.map((device) => ({
        deviceId: device.id,
        name: device.name,
        connected: device.connections.length > 0,
      }));
    });
  }
  async revoke(userId: string, deviceId: string, reason: UserDeviceRevokeReason): Promise<boolean> {
    const changed = await runAsSystem("revoke an owned native computer", () =>
      this.prisma.$transaction(async (tx) => {
        await lock(tx, userId);
        const result = await tx.userDevice.updateMany({
          where: { id: deviceId, userId, revokedAt: null },
          data: { revokedAt: this.now(), revokedBy: reason },
        });
        if (result.count) await tx.userDeviceConnection.deleteMany({ where: { deviceId } });
        return result.count > 0;
      }),
    );
    if (changed) await this.notify(userId, [deviceId], reason);
    return changed;
  }
  async releaseSignedOut(userId: string): Promise<void> {
    const ended = await runAsSystem("release computers whose sign-in ended", () =>
      this.prisma.$transaction(async (tx) => {
        await lock(tx, userId);
        const devices = await tx.userDevice.findMany({
          where: { userId, revokedAt: null },
          select: { id: true, sessionId: true },
        });
        const sessions = await tx.session.findMany({
          where: {
            userId,
            id: { in: devices.flatMap((device) => (device.sessionId ? [device.sessionId] : [])) },
            expiresAt: { gt: this.now() },
          },
          select: { id: true },
        });
        const live = new Set(sessions.map((session) => session.id));
        const ids = devices
          .filter((device) => !device.sessionId || !live.has(device.sessionId))
          .map((device) => device.id);
        if (ids.length) {
          await tx.userDevice.updateMany({
            where: { id: { in: ids }, userId, revokedAt: null },
            data: { revokedAt: this.now(), revokedBy: "session" },
          });
          await tx.userDeviceConnection.deleteMany({ where: { deviceId: { in: ids } } });
        }
        return ids;
      }),
    );
    await this.notify(userId, ended, "session");
  }
  async endSession(previous: UserDeviceSession, nextSessionId?: string): Promise<void> {
    const ended = await runAsSystem("end a native computer sign-in", () =>
      this.prisma.$transaction(async (tx) => {
        await lock(tx, previous.userId);
        const where = { userId: previous.userId, sessionId: previous.sessionId, revokedAt: null };
        if (
          nextSessionId &&
          (await this.live(tx, { userId: previous.userId, sessionId: nextSessionId }))
        ) {
          await tx.userDevice.updateMany({ where, data: { sessionId: nextSessionId } });
          return [];
        }
        const devices = await tx.userDevice.findMany({ where, select: { id: true } });
        const ids = devices.map((device) => device.id);
        await tx.userDevice.updateMany({
          where,
          data: { revokedAt: this.now(), revokedBy: "session" },
        });
        if (ids.length)
          await tx.userDeviceConnection.deleteMany({ where: { deviceId: { in: ids } } });
        return ids;
      }),
    );
    await this.notify(previous.userId, ended, "session");
  }
  async revokeUser(userId: string): Promise<void> {
    const ids = await runAsSystem("remove native computer account access", () =>
      this.prisma.$transaction(async (tx) => {
        await lock(tx, userId);
        const devices = await tx.userDevice.findMany({
          where: { userId, revokedAt: null },
          select: { id: true },
        });
        await tx.userDevice.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: this.now(), revokedBy: "account" },
        });
        const ids = devices.map((device) => device.id);
        if (ids.length)
          await tx.userDeviceConnection.deleteMany({ where: { deviceId: { in: ids } } });
        return ids;
      }),
    );
    await this.notify(userId, ids, "account");
  }
}
