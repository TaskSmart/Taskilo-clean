import type { NotificationMessage } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { countUnreadInboxChats } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";

/** A failed count must not clear a push badge or suppress the notification. */
export async function withInboxBadge(
  prisma: PrismaClient,
  owner: { userId: string; spaceId: string },
  message: NotificationMessage,
): Promise<NotificationMessage> {
  try {
    return { ...message, badge: await countUnreadInboxChats(prisma, owner) };
  } catch (error) {
    getLogger().error("notification unread count", error);
    return message;
  }
}
