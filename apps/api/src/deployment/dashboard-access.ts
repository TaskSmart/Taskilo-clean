import type { DashboardGrant, DashboardRole } from "@rakazo/contracts";
import { DashboardReaderSchema } from "@rakazo/contracts";
import { ClientError, isMessagingEmail } from "@rakazo/core";
import { runAsSystem } from "@rakazo/db";
import type { RouterDeps } from "../router.js";

type DashboardUser = { email: string; emailVerified: boolean; deactivatedAt: Date | null };

export async function dashboardRole(
  { env, prisma }: Pick<RouterDeps, "env" | "prisma">,
  userId: string,
  user: DashboardUser | null,
): Promise<DashboardRole | null> {
  if (!env.adminDashboardEmail || !user?.emailVerified || user.deactivatedAt) return null;
  if (user.email.toLowerCase() === env.adminDashboardEmail) return "owner";

  const grant = await runAsSystem("check the current user's dashboard access", () =>
    prisma.dashboardAdmin.findUnique({ where: { userId }, select: { userId: true } }),
  );
  if (grant) return "admin";
  const reader = await runAsSystem("check dashboard read access", () =>
    prisma.dashboardReader.findUnique({ where: { userId }, select: { role: true } }),
  );
  return DashboardReaderSchema.safeParse(reader?.role).data ?? null;
}

export async function addDashboardAdmin(
  { env, prisma }: Pick<RouterDeps, "env" | "prisma">,
  email: string,
  role: DashboardGrant = "admin",
) {
  const normalizedEmail = email.toLowerCase();
  if (normalizedEmail === env.adminDashboardEmail)
    throw new ClientError("CONFLICT", "The dashboard owner already has access.");

  const user = isMessagingEmail(normalizedEmail)
    ? null
    : await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true, emailVerified: true, deactivatedAt: true },
      });
  if (!user?.emailVerified || user.deactivatedAt)
    throw new ClientError("NOT_FOUND", "Enter the email of an active, verified account.");

  await setDashboardGrant(prisma, user.id, role);
}

export async function setDashboardGrant(
  prisma: RouterDeps["prisma"],
  userId: string,
  role: DashboardGrant | null,
) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "user" WHERE id=${userId} FOR UPDATE`;
    if (role !== "admin") await tx.dashboardAdmin.deleteMany({ where: { userId } });
    if (role === "admin" || !role) await tx.dashboardReader.deleteMany({ where: { userId } });
    if (role === "admin")
      await tx.dashboardAdmin.upsert({ where: { userId }, create: { userId }, update: { userId } });
    else if (role)
      await tx.dashboardReader.upsert({
        where: { userId },
        create: { userId, role },
        update: { role },
      });
  });
}
