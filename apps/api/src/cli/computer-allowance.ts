import { contentKeyProviderFromEnv, unwrapEnvFromKeyManager } from "@rakazo/adapters";
import { SANDBOX_SIZE_HOURLY_COST_MICROS } from "@rakazo/contracts";
import {
  createDb,
  grantComputerAllowance,
  MICROS_PER_DOLLAR,
  runAsSystem,
  sandboxAllowancePlan,
} from "@rakazo/db";
import { loadEnv } from "../env.js";

const [action, organizationId, amount, ...extra] = process.argv.slice(2);
const standardHourCents = SANDBOX_SIZE_HOURLY_COST_MICROS.standard / (MICROS_PER_DOLLAR / 100);
const amountCents =
  action === "grant-hours"
    ? /^[1-9]\d{0,5}$/.test(amount ?? "")
      ? Number(amount) * standardHourCents
      : null
    : /^(?:0|[1-9]\d{0,4})(?:\.\d{1,2})?$/.test(amount ?? "")
      ? Math.round(Number(amount) * 100)
      : null;
const granting = action === "grant" || action === "grant-hours";
if (
  !organizationId ||
  extra.length ||
  (!granting && action !== "status") ||
  (granting
    ? amountCents === null || amountCents <= 0 || amountCents > 1_000_000
    : amount !== undefined)
) {
  process.stderr.write(
    "Usage: computer-allowance.js grant <organization-id> <extra-usd> | grant-hours <organization-id> <standard-hours> | status <organization-id>\n",
  );
  process.exit(2);
}

await unwrapEnvFromKeyManager();
const env = loadEnv();
const { prisma, pool } = createDb(env.databaseUrl, { keyProvider: contentKeyProviderFromEnv() });
try {
  await runAsSystem("manage an organization's computer allowance", async () => {
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!organization) throw new Error("No organization has that id");
    let plan = await sandboxAllowancePlan(prisma, organizationId, new Date());
    if (!plan) {
      process.stdout.write("Computers are not limited on this deployment.\n");
      return;
    }
    if (amountCents !== null) {
      await grantComputerAllowance(prisma, organizationId, amountCents);
      plan = (await sandboxAllowancePlan(prisma, organizationId))!;
    }
    // Hours left are what Billing shows; it prices runs with the provider, which this cannot.
    const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
    process.stdout.write(
      `Allowance this period: ${usd(plan.limitCents)} (extra granted: ${usd(plan.extraCents)})\nStandard-hour equivalents: ${plan.limitCents / standardHourCents}\nPeriod began: ${plan.since.toISOString()}\nResets: ${plan.resetsAt?.toISOString() ?? "no scheduled reset"}\n`,
    );
  });
} finally {
  await prisma.$disconnect();
  await pool.end();
}
