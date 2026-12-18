import type { DashboardAction } from "@rakazo/contracts";
import { ClientError, isMessagingEmail } from "@rakazo/core";
import type { RouterDeps } from "../router.js";
import { dashboardHistory } from "./dashboard-history.js";

async function permissions(deps: RouterDeps, actorId: string, userId: string) {
  const db = deps.prisma;
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerified: true, deactivatedAt: true, createdAt: true },
  });
  if (!user || isMessagingEmail(user.email))
    throw new ClientError("NOT_FOUND", "Account not found.");
  const [admin, reader, linked, removed, owner] = await Promise.all([
    db.dashboardAdmin.count({ where: { userId } }),
    db.dashboardReader.count({ where: { userId } }),
    db.scimUser.count({ where: { userId } }),
    db.scimIdentityTombstone.count({ where: { userId } }),
    db.deploymentSettings.count({ where: { ownerUserId: userId } }),
  ]);
  const directoryManaged = linked + removed > 0;
  const canManage =
    actorId !== userId &&
    user.email.toLowerCase() !== deps.env.adminDashboardEmail &&
    !(admin || reader || owner);
  return {
    user,
    canManage,
    directoryManaged,
    canReset: !!(
      canManage &&
      !directoryManaged &&
      deps.dashboardReset &&
      user.emailVerified &&
      !user.deactivatedAt
    ),
  };
}

export async function dashboardProfile(deps: RouterDeps, actorId: string, userId: string) {
  const { user, canManage, canReset, directoryManaged } = await permissions(deps, actorId, userId);
  const db = deps.prisma;
  const [login, profile, bots, sessions] = await Promise.all([
    db.securityEvent.findFirst({
      where: { userId, type: "auth.sign_in" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    db.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        accounts: { select: { providerId: true } },
        _count: { select: { passkeys: true } },
        members: {
          select: {
            role: true,
            organization: { select: { name: true, billing: { select: { status: true } } } },
            spaceMemberships: { select: { space: { select: { name: true } } } },
          },
        },
      },
    }),
    db.bot.count({ where: { userId, archivedAt: null } }),
    dashboardHistory(db, { view: "sessions", userId }),
  ]);
  return {
    lastLogin: login?.createdAt.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
    verified: user.emailVerified,
    suspended: !!user.deactivatedAt,
    canManage,
    canReset,
    directoryManaged,
    bots,
    sessions,
    methods: [
      ...new Set([
        ...profile.accounts.map((a) => a.providerId),
        ...(profile._count.passkeys ? ["passkey"] : []),
      ]),
    ],
    memberships: profile.members.map((m) => ({
      organization: m.organization.name,
      role: m.role,
      subscription: m.organization.billing?.status ?? null,
      spaces: m.spaceMemberships.map((s) => s.space.name),
    })),
  };
}

export async function accountAction(deps: RouterDeps, actorId: string, input: DashboardAction) {
  const { userId, action } = input;
  const { user, canManage, canReset, directoryManaged } = await permissions(deps, actorId, userId);
  if (!canManage) throw new ClientError("FORBIDDEN", "This account is protected.");
  const db = deps.prisma;
  if (action === "revoke") {
    const n =
      await db.$executeRaw`DELETE FROM "session" WHERE "userId"=${userId} AND encode(sha256(convert_to(id,'UTF8')),'hex')=${input.sessionRef}`;
    if (!n) throw new ClientError("NOT_FOUND", "Session no longer available.");
  } else if (action === "revokeAll") {
    await db.session.deleteMany({ where: { userId } });
  } else if (action === "resetPassword") {
    if (!canReset || !deps.dashboardReset)
      throw new ClientError("FORBIDDEN", "Password reset is unavailable.");
    const recent = await db.securityEvent.findFirst({
      where: {
        type: "deployment.settings.changed",
        createdAt: { gt: new Date(Date.now() - 300000) },
        AND: [
          { metadata: { path: ["action"], equals: "resetPassword" } },
          { metadata: { path: ["userId"], equals: userId } },
        ],
      },
      select: { id: true },
    });
    if (recent) throw new ClientError("TOO_MANY_REQUESTS", "A reset was requested recently.");
    await deps.dashboardReset(user.email);
  } else {
    if (directoryManaged || !deps.dashboardAccountStatus)
      throw new ClientError("FORBIDDEN", "Account status is managed elsewhere.");
    const result = await deps.dashboardAccountStatus(userId, action === "reactivate");
    if (result === "directory")
      throw new ClientError("CONFLICT", "Account status is managed by the directory.");
  }
  return { ok: true as const };
}
