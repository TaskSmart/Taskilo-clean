import type { Prisma } from "./database/client.js";

/** Lock before creating a following routine, so a concurrent zone save cannot miss it. */
export async function sharedAccountTimezone(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<string> {
  const [row] = await tx.$queryRaw<
    Array<{ timezone: string | null }>
  >`SELECT timezone FROM "user" WHERE id = ${userId} FOR SHARE`;
  return row?.timezone ?? "UTC";
}
