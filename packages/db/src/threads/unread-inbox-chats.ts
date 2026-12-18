import { GROUP_MEMBER_MIN } from "@rakazo/contracts";
import { GUEST_ROLE } from "../billing/billing.js";
import type { PrismaClient } from "../database/client.js";
import { runAsSystem } from "../database/row-security.js";
import { homeOrganizationId } from "../spaces/space-creation.js";

/** Counts this member's unread chats in their sidebar, including invited guest Spaces. */
export function countUnreadInboxChats(
  prisma: PrismaClient,
  { userId, spaceId }: { userId: string; spaceId: string },
): Promise<number> {
  return runAsSystem("count the member's own unread inbox chats", async () => {
    const home = await homeOrganizationId(prisma, { userId, spaceId });
    const [result] = await prisma.$queryRaw<Array<{ count: number }>>`
      WITH selected_organization AS (
        SELECT s."organizationId" FROM spaces s
        JOIN space_members m ON m."spaceId" = s.id
          AND m."organizationId" = s."organizationId" AND m."userId" = ${userId}
        JOIN member o ON o."organizationId" = m."organizationId" AND o."userId" = m."userId"
        WHERE s.id = ${spaceId} AND s."deletingAt" IS NULL
          AND NOT EXISTS (SELECT 1 FROM spaces d
            WHERE d."organizationId" = s."organizationId"
              AND d."deletionClaimId" LIKE 'organization-deletion:%')
      ), member_spaces AS (
        SELECT s.id FROM spaces s
        CROSS JOIN selected_organization
        JOIN space_members m ON m."spaceId" = s.id
          AND m."organizationId" = s."organizationId" AND m."userId" = ${userId}
        JOIN member org ON org."organizationId" = m."organizationId" AND org."userId" = m."userId"
        WHERE s."deletingAt" IS NULL
          AND (s."organizationId" = ${home} OR org.role = ${GUEST_ROLE})
          AND NOT EXISTS (SELECT 1 FROM spaces d
            WHERE d."organizationId" = s."organizationId"
              AND d."deletionClaimId" LIKE 'organization-deletion:%')
      )
      SELECT count(*)::int AS count FROM threads t
      JOIN member_spaces m ON m.id = t."spaceId"
      JOIN thread_reads r ON r."threadId" = t.id AND r."spaceId" = t."spaceId"
        AND r."userId" = ${userId}
      WHERE r.unread
        AND (r."snoozedUntil" IS NULL OR r."snoozedUntil" <= timezone('UTC', now()))
        AND t."externalConversationId" IS NULL AND t."helperBotId" IS NULL
        AND (
          EXISTS (SELECT 1 FROM bots b WHERE b.id = t."botId"
            AND b."spaceId" = t."spaceId"
            AND b."archivedAt" IS NULL)
          OR EXISTS (SELECT 1 FROM chat_groups g WHERE g.id = t."groupId"
            AND g."spaceId" = t."spaceId"
            AND g."archivedAt" IS NULL
            AND (SELECT count(*) FROM chat_group_members gm JOIN bots b ON b.id = gm."botId"
              WHERE gm."groupId" = g.id AND b."spaceId" = g."spaceId"
                AND b."archivedAt" IS NULL) >= ${GROUP_MEMBER_MIN})
        )`;
    return result?.count ?? 0;
  });
}
