import type { PrismaClient } from "@rakazo/db";

/** Mailbox proof must retire access installed before the mailbox was verified. */
export async function revokeUnprovenCredentials(
  prisma: PrismaClient,
  userId: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.passkey.deleteMany({ where: { userId } });
    await tx.account.deleteMany({ where: { userId, providerId: { not: "credential" } } });
    await tx.messagingIdentity.deleteMany({ where: { userId } });
    await tx.messagingLinkCode.deleteMany({ where: { userId } });
    await tx.userDevice.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    // Taskilo's paired native hosts are another persistent account credential.
    await tx.localAgentDevice.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });
}
