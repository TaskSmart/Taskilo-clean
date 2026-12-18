import type { DashboardActivity, DashboardRunActivity } from "@rakazo/contracts";
import { SignupSurface } from "@rakazo/contracts";
import { MESSAGING_EMAIL_SUFFIX } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { Prisma } from "@rakazo/db";

import { deploymentAiUsage } from "./ai-usage.js";

const DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const RUN_TRIGGERS = ["user", "messaging", "routine", "webhook"] as const;
const humanAccount = Prisma.sql`right(lower(u.email), length(${MESSAGING_EMAIL_SUFFIX})) <> ${MESSAGING_EMAIL_SUFFIX}`;

export function dashboardActivityWindow(now: Date) {
  const today = Math.floor(now.getTime() / DAY_MS) * DAY_MS;
  return { from: new Date(today - (DAYS - 1) * DAY_MS), through: now };
}

export async function deploymentRunActivity(
  prisma: PrismaClient,
  { from, through }: ReturnType<typeof dashboardActivityWindow>,
  userId?: string,
): Promise<DashboardRunActivity> {
  const group = userId ? Prisma.sql`AND r."userId" = ${userId}` : Prisma.sql`AND ${humanAccount}`;
  const rows = await prisma.$queryRaw<{ trigger: (typeof RUN_TRIGGERS)[number]; count: bigint }[]>`
    SELECT r.trigger, count(*) AS count
    FROM runs r JOIN "user" u ON u.id = r."userId"
    WHERE r."startedAt" BETWEEN ${from} AND ${through}
      AND r.trigger IN (${Prisma.join(RUN_TRIGGERS)})
      ${group}
    GROUP BY r.trigger
  `;
  const counts = { user: 0, messaging: 0, routine: 0, webhook: 0 };
  for (const row of rows) counts[row.trigger] = Number(row.count);
  return counts;
}

export async function deploymentActivity(
  prisma: PrismaClient,
  now = new Date(),
): Promise<DashboardActivity> {
  const window = dashboardActivityWindow(now);
  const { from, through } = window;
  const [signupRows, ai, runs] = await Promise.all([
    prisma.$queryRaw<
      { date: string; platform: string | null; signups: bigint; verified: bigint }[]
    >`
      SELECT to_char(u."createdAt", 'YYYY-MM-DD') AS date, u."signupSurface" AS platform,
        count(*) AS signups, count(*) FILTER (WHERE u."emailVerified") AS verified
      FROM "user" u
      WHERE u."createdAt" BETWEEN ${from} AND ${through} AND ${humanAccount}
      GROUP BY 1, 2
    `,
    deploymentAiUsage(prisma, window),
    deploymentRunActivity(prisma, window),
  ]);

  const platforms = new Map<DashboardActivity["signupPlatforms"][number]["platform"], number>();
  const byDay = new Map<string, number>();
  let signups = 0;
  let verifiedSignups = 0;
  for (const row of signupRows) {
    const count = Number(row.signups);
    const platform = SignupSurface.safeParse(row.platform).data ?? null;
    platforms.set(platform, (platforms.get(platform) ?? 0) + count);
    byDay.set(row.date, (byDay.get(row.date) ?? 0) + count);
    signups += count;
    verifiedSignups += Number(row.verified);
  }
  return {
    signups,
    verifiedSignups,
    dailySignups: Array.from({ length: DAYS }, (_, day) => {
      const date = new Date(from.getTime() + day * DAY_MS).toISOString().slice(0, 10);
      return { date, signups: byDay.get(date) ?? 0 };
    }),
    signupPlatforms: Array.from(platforms, ([platform, signups]) => ({ platform, signups })).sort(
      (a, b) => b.signups - a.signups || (a.platform ?? "").localeCompare(b.platform ?? ""),
    ),
    ...ai,
    runs,
  };
}
