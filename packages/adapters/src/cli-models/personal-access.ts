import type { PrismaClient } from "@rakazo/db";
import { runAsSystem } from "@rakazo/db";

export type PersonalCliAccessCheck = () => Promise<string | undefined>;
export const PERSONAL_CLI_BILLING_REFUSAL =
  "Personal CLI access is turned off on servers that bill for model usage.";
export const PERSONAL_CLI_SHARED_REFUSAL =
  "Personal CLI access runs only on a server with one account, because its sign-in belongs to one person.";

/** Recheck every turn. Taskilo counts every account, including uncompleted signups. */
export function personalCliAccessCheck(deps: {
  prisma: PrismaClient;
  billingEnabled?: boolean;
}): PersonalCliAccessCheck {
  return async () => {
    if (deps.billingEnabled) return PERSONAL_CLI_BILLING_REFUSAL;
    const people = await runAsSystem("check that Personal CLI access serves one person", () =>
      deps.prisma.user.count(),
    );
    return people === 1 ? undefined : PERSONAL_CLI_SHARED_REFUSAL;
  };
}
