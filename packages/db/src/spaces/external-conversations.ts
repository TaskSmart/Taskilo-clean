import type { Actor, ExternalConversation, ExternalConversationPolicy } from "@rakazo/contracts";

import { AutomatedSenderPoliciesSchema } from "@rakazo/contracts";
import type { PrismaClient } from "../database/client.js";
import { Prisma } from "../database/client.js";

import { IsolationError } from "../database/scope.js";

import { withNewestThreadMessages } from "../threads/preview-messages.js";
import { previewFromBlocks } from "../threads/thread-listing.js";

import { readStateFor, unreadFor } from "../threads/thread-reads.js";

export function createExternalConversationRepos(prisma: PrismaClient) {
  return {
    async listForSpaces(actor: Actor, spaceIds: string[]): Promise<ExternalConversation[]> {
      if (spaceIds.length === 0) return [];
      const rows = await prisma.externalConversation.findMany({
        where: {
          spaceId: { in: spaceIds },
          userId: actor.userId,
          bot: { archivedAt: null },
          thread: { isNot: null },
        },
        select: {
          id: true,
          spaceId: true,
          botId: true,
          provider: true,
          displayName: true,
          participantNames: true,
          teamChatAmbientEnabled: true,
          teamChatRules: true,
          automatedSenderPolicies: true,
          updatedAt: true,
          thread: { select: { id: true, reads: readStateFor(actor.userId) } },
        },
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      });
      if (!rows.length) return [];
      const conversations = await withNewestThreadMessages(prisma, rows, 1);
      // Nested Prisma limits apply after fetching all rows across the conversations.
      const senders = await prisma.$queryRaw<
        { externalConversationId: string; senderId: string; senderName: string }[]
      >(Prisma.sql`
        SELECT m."externalConversationId", m."senderId", m."senderName"
        FROM unnest(${rows.map(({ id }) => id)}::text[]) AS c(id)
        CROSS JOIN LATERAL (
          SELECT "externalConversationId", "senderId", "senderName", "createdAt", id
          FROM external_messages
          WHERE "externalConversationId" = c.id AND "senderIsBot"
          ORDER BY "createdAt" DESC, id DESC
          LIMIT 100
        ) m
        ORDER BY m."externalConversationId", m."createdAt" DESC, m.id DESC
      `);
      const byConversation = new Map<string, typeof senders>();
      for (const row of senders) {
        const group = byConversation.get(row.externalConversationId);
        if (group) group.push(row);
        else byConversation.set(row.externalConversationId, [row]);
      }
      return conversations.map((conversation) => {
        if (!conversation.thread) {
          throw new IsolationError("External conversation is missing its thread");
        }
        return {
          id: conversation.id,
          spaceId: conversation.spaceId,
          botId: conversation.botId,
          provider: conversation.provider,
          displayName: conversation.displayName,
          participantNames: conversation.participantNames,
          teamChatAmbientEnabled: conversation.teamChatAmbientEnabled,
          teamChatRules: conversation.teamChatRules,
          automatedSenderPolicies: AutomatedSenderPoliciesSchema.parse(
            conversation.automatedSenderPolicies,
          ),
          automatedSenders: [
            ...new Map(
              (byConversation.get(conversation.id) ?? []).map(({ senderId, senderName }) => [
                senderId,
                { id: senderId, name: senderName },
              ]),
            ).values(),
          ],
          threadId: conversation.thread.id,
          preview: previewFromBlocks(conversation.thread.messages[0]?.blocks),
          unread: unreadFor(conversation.thread),
          updatedAt: conversation.updatedAt.toISOString(),
        };
      });
    },
    async updatePolicy(
      actor: Actor,
      externalConversationId: string,
      policy: ExternalConversationPolicy,
    ): Promise<ExternalConversationPolicy> {
      const result = await prisma.externalConversation.updateMany({
        where: {
          id: externalConversationId,
          spaceId: actor.spaceId,
          userId: actor.userId,
        },
        data: policy,
      });
      if (result.count !== 1) throw new IsolationError();
      return policy;
    },
  };
}
