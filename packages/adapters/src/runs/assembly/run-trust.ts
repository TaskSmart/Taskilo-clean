import type { MessageBlock } from "@rakazo/contracts";
import type { ActionApprovalRule } from "@rakazo/core";
import {
  BACKGROUND_HELPER_TRIGGER,
  connectorKindFromToolName,
  HELPER_RESULT_TRIGGER,
  inboundRoutinePrompts,
  SITE_SENDING_TOOLS,
  siteAlwaysAllowed,
  toolResultTaintsRun,
} from "@rakazo/core";
import { normalizedHttpUrl, sitesInText, urlSite } from "@rakazo/core/egress";
import type { PrismaClient } from "@rakazo/db";
import {
  findAutoReviewPreference,
  listApprovalRules,
  readJsonColumn,
  readMessageBlocks,
  storedBatchActions,
  storedMessageBlocks,
} from "@rakazo/db";
import { z } from "zod";
import {
  boundDirectApprovalDetails,
  catalogApprovalDetails,
} from "../../approvals/approval-effect.js";
import { deploymentAutoReviewDefault } from "../../approvals/auto-review.js";

const savedFetch = z.object({ url: z.string().optional() });
function savedFetchUrl(row: { id: string; request: unknown }) {
  return readJsonColumn(
    savedFetch,
    row.request,
    { table: "external_effects", column: "request", id: row.id },
    { fallback: {} },
  ).url;
}
const CATALOG_MARKER = "__rakazoCatalogTool";

const PASSED_STATUSES = new Set(["approved", "executing", "uncertain", "completed"]);

import {
  REVIEW_OWNER_MESSAGES,
  REVIEW_OWNER_MESSAGES_WINDOW_MS,
} from "../../approvals/review-owner-messages.js";

import type { EffectiveModelRole } from "../../models/model-roles.js";

import { effectiveModelRole } from "../../models/model-roles.js";

import { routineTaskInstructions } from "../../routines/routine-watch.js";

import type { ExecutorDeps } from "../executor/executor-deps.js";

import { CATALOG_APPROVAL_TOOL, PASSED_EFFECT_STATUSES } from "../lifecycle/run-effects.js";

import { loadRunOrigin } from "../lifecycle/run-origin.js";

import { BUILTIN_AGENT_TOOL_NAMES } from "../tools/run-tool-selection.js";

import { modelCreditBillingEnabled } from "../turn/run-model.js";

/** Read trust belongs to a bound connection resource, never its display name or tool alias. */
export function connectorTrustKey(
  route:
    | {
        connectorId: string;
        resourceId?: string;
        resourceRevision?: string | number;
      }
    | undefined,
  kind: string,
): string {
  return route?.connectorId && route.resourceId
    ? `resource:${route.connectorId}:${route.resourceId}:${JSON.stringify(route.resourceRevision ?? null)}`
    : `connector:${route?.connectorId ?? ""}:kind:${kind.toLowerCase()}`;
}

export function ownerMessageWords(
  source: {
    id?: string;
    role: string;
    threadId: string;
    blocks: unknown;
  } | null,
  threadId: string,
): string {
  if (source?.role !== "user" || source.threadId !== threadId || !Array.isArray(source.blocks))
    return "";
  const read = readMessageBlocks({ id: source.id ?? source.threadId, blocks: source.blocks });
  if (
    !read.intact ||
    !read.blocks.every((block) =>
      block.kind === "text"
        ? typeof block.text === "string"
        : block.kind === "file" || block.kind === "image",
    )
  )
    return "";
  return read.blocks.flatMap((block) => (block.kind === "text" ? [block.text] : [])).join("\n");
}

/** Run-local trust. A later lease is conservative even before durable raw replay is available. */
export function createRunTrust(input: {
  prisma: Pick<PrismaClient, "externalEffect">;
  run: {
    id: string;
    userId: string;
    spaceId: string;
    trigger: string;
    threadId: string;
  };
  fence: number;
  source: {
    id?: string;
    role: string;
    threadId: string;
    blocks: unknown;
  } | null;
  taskPrompt: string;
  connectorProviders: string[];
  builtinNames: ReadonlySet<string>;
}) {
  const { run, source } = input;
  const ownerStarted =
    run.trigger === "user" ||
    run.trigger === "call_end" ||
    (run.trigger === "follow_up" && source?.role === "user");
  let tainted = !ownerStarted || input.fence > 1;
  const sourceWords = ["user", "follow_up"].includes(run.trigger)
    ? ownerMessageWords(source, run.threadId)
    : "";
  // Only saved owner instructions can authorize destinations; watch evidence is external.
  const ownerWords =
    sourceWords ||
    (run.trigger === "routine" && input.fence === 1
      ? routineTaskInstructions(input.taskPrompt)
      : "");
  const sites = sitesInText(ownerWords);
  const connectors = new Set<string>();
  const searchUrls = new Set<string>();
  let restored: Promise<void> | undefined;
  const restore = () =>
    (restored ??= input.prisma.externalEffect
      .findMany({
        where: { runId: run.id, spaceId: run.spaceId, run: { userId: run.userId } },
        select: { id: true, kind: true, status: true, request: true },
      })
      .then((rows) => {
        for (const row of rows) {
          if (!PASSED_STATUSES.has(row.status)) continue;
          if (row.kind === "web_fetch") {
            const url = savedFetchUrl(row);
            const site = url ? urlSite(url) : undefined;
            if (site) sites.add(site);
          } else if (!input.builtinNames.has(row.kind)) {
            const route =
              boundDirectApprovalDetails(row.request, CATALOG_MARKER)?.route ??
              catalogApprovalDetails(row.request, CATALOG_MARKER)?.route;
            // Old unbound installed tools cannot establish trust in a current resource.
            if (route)
              connectors.add(
                connectorTrustKey(
                  route,
                  connectorKindFromToolName(row.kind, input.connectorProviders),
                ),
              );
          }
        }
      }));
  return {
    ownerWords,
    isTainted: () => tainted,
    markOutside: () => {
      tainted = true;
    },
    noteResult: (name: string) => {
      if (toolResultTaintsRun(name)) tainted = true;
    },
    async trustsSite(url: string) {
      await restore();
      const normalized = normalizedHttpUrl(url),
        site = urlSite(url);
      return Boolean(normalized && site && (searchUrls.has(normalized) || sites.has(site)));
    },
    async trustsConnector(key: string) {
      await restore();
      return connectors.has(key);
    },
    allowSite: (site: string) => {
      sites.add(site);
    },
    allowConnector: (key: string) => {
      connectors.add(key);
    },
    noteSearchResults(result: unknown) {
      if (
        !result ||
        typeof result !== "object" ||
        !("results" in result) ||
        !Array.isArray(result.results)
      )
        return;
      for (const hit of result.results.slice(0, 10)) {
        if (!hit || typeof hit.url !== "string") continue;
        const url = normalizedHttpUrl(hit.url);
        if (url) searchUrls.add(url);
      }
    },
  };
}

/**
 * Read trust for each app a batch reaches, since every batch shares one tool: a Gmail batch must
 * not make a later Slack read trusted, nor one server's batch a batch on another server. An action
 * outside every connected app keys by its own name.
 */
export function connectorTrustKeys(
  batchActions: readonly string[] | undefined,
  route:
    | {
        connectorId: string;
        resourceId?: string;
      }
    | undefined,
  connectorKind: string,
  providers: string[],
): string[] {
  const connection = connectorTrustKey(route, connectorKind);
  if (!batchActions?.length) return [connection];
  const apps = providers.map((provider) => provider.toLowerCase());
  return batchActions.map((name) => {
    const action = name.toLowerCase();
    const app = apps
      .filter((kind) => action === kind || action.startsWith(`${kind}_`))
      .sort((left, right) => right.length - left.length)[0];
    return `${connection}:${app ?? action}`;
  });
}

/** Approval and trust lookups a run's tool calls share, each loaded at most once. */
export function createRunTrustLoaders(
  deps: ExecutorDeps,
  input: {
    run: {
      userId: string;
      spaceId: string;
      trigger: string;
      delegatedFromRunId?: string | null;
      threadId?: string;
      sourceMessageId?: string | null;
    };
    runId: string;
    botId: string;
    taskPrompt: string;
    ownerStartedRun: boolean;
    messagingChannelRun: boolean;
    sourceMessage: {
      id: string;
      role: string;
      blocks: unknown;
    } | null;
    /** The owner's own chat-app message that started a messaging run; absent for anyone else. */
    ownerChatMessageBlocks?: MessageBlock[];
    connectedPlugins: readonly {
      provider: string;
    }[];
  },
) {
  const {
    run,
    runId,
    botId,
    taskPrompt,
    ownerStartedRun,
    messagingChannelRun,
    sourceMessage,
    ownerChatMessageBlocks,
    connectedPlugins,
  } = input;
  let approvalRulesPromise: Promise<ActionApprovalRule[]> | undefined;
  const loadApprovalRules = () => {
    approvalRulesPromise ??= listApprovalRules(deps.prisma, {
      userId: run.userId,
      spaceId: run.spaceId,
    }).then((rules) => rules as ActionApprovalRule[]);
    return approvalRulesPromise;
  };
  let approvalModelPromise: Promise<EffectiveModelRole> | undefined;
  const loadApprovalModel = () =>
    (approvalModelPromise ??= modelCreditBillingEnabled(deps).then((includedApproval) =>
      effectiveModelRole(deps.prisma, { userId: run.userId, spaceId: run.spaceId }, "approval", {
        includedApproval,
      }),
    ));
  let autoReviewPreferencePromise:
    | Promise<{
        enabled: boolean;
        skipApprovals: boolean;
      }>
    | undefined;
  const loadAutoReviewPreference = () => {
    autoReviewPreferencePromise ??= findAutoReviewPreference(deps.prisma, {
      userId: run.userId,
      spaceId: run.spaceId,
    }).then((row) => ({
      enabled: row?.enabled ?? deploymentAutoReviewDefault(),
      skipApprovals: row?.skipApprovals ?? false,
    }));
    return autoReviewPreferencePromise;
  };
  // The owner's own words for this run: the message they sent (in Rakazo or their own chat app),
  // or the instructions of the routine that started it. Never a bot, channel or webhook message,
  // or a tool result. These name the sites a run is given, and are all Auto Review sees of a new
  // site's run and of a memory save after outside content.
  let ownerWordsPromise: Promise<string> | undefined;
  const loadOwnerWords = () => {
    ownerWordsPromise ??= (async () => {
      if (run.trigger === BACKGROUND_HELPER_TRIGGER || run.trigger === HELPER_RESULT_TRIGGER) {
        // Delegation inherits privacy; outside speakers cannot authorize owner actions.
        if (messagingChannelRun) return "";
        const origin = await loadRunOrigin(deps.prisma, {
          ...run,
          id: runId,
          botId,
          delegatedFromRunId: run.delegatedFromRunId ?? null,
        });
        const message = origin?.sourceMessage;
        if (
          message?.role !== "user" ||
          message.authorUserId !== run.userId ||
          message.threadId !== origin?.threadId
        )
          return "";
        return storedMessageBlocks(message)
          .flatMap((block) => (block.kind === "text" ? [block.text] : []))
          .join("\n");
      }
      // The executor passes chat-app blocks only for the owner's own message.
      const ownerBlocks =
        ownerStartedRun && !messagingChannelRun && sourceMessage?.role === "user"
          ? storedMessageBlocks(sourceMessage)
          : run.trigger === "messaging"
            ? ownerChatMessageBlocks
            : undefined;
      if (ownerBlocks) {
        return ownerBlocks
          .flatMap((block) => (block.kind === "text" ? [block.text] : []))
          .join("\n");
      }
      // Saved when the routine fired, so a later edit cannot change what this run judges.
      if (run.trigger === "routine") return routineTaskInstructions(taskPrompt);
      if (run.trigger === "webhook") {
        const routines = await deps.prisma.routine.findMany({
          where: { botId: botId, spaceId: run.spaceId, userId: run.userId },
          select: { name: true, prompt: true },
        });
        return inboundRoutinePrompts(taskPrompt, routines).join("\n\n");
      }
      return "";
    })();
    return ownerWordsPromise;
  };
  // The owner's own earlier messages in the chat their message started this run from, oldest
  // first. Only their own chat messages count: never a bot's, a channel member's or a tool's.
  let earlierOwnerMessagesPromise: Promise<string[]> | undefined;
  const loadEarlierOwnerMessages = () => {
    earlierOwnerMessagesPromise ??= (async () => {
      // A chat-app run's message is not loaded with the run, so it is read here by the same checks.
      const sourceId =
        sourceMessage?.id ?? (run.trigger === "messaging" ? run.sourceMessageId : undefined);
      if (
        !run.threadId ||
        !ownerStartedRun ||
        messagingChannelRun ||
        !sourceId ||
        run.trigger === BACKGROUND_HELPER_TRIGGER ||
        run.trigger === HELPER_RESULT_TRIGGER
      )
        return [];
      const source = await deps.prisma.message.findUnique({
        where: { id: sourceId },
        select: { seq: true, threadId: true, authorUserId: true, role: true, createdAt: true },
      });
      if (
        source?.role !== "user" ||
        source.threadId !== run.threadId ||
        source.authorUserId !== run.userId
      )
        return [];
      const rows = await deps.prisma.message.findMany({
        where: {
          threadId: run.threadId,
          role: "user",
          authorUserId: run.userId,
          seq: { lt: source.seq },
          createdAt: {
            gte: new Date(source.createdAt.getTime() - REVIEW_OWNER_MESSAGES_WINDOW_MS),
          },
        },
        orderBy: { seq: "desc" },
        // Messages with only files or images hold no words, so look a little further back.
        take: REVIEW_OWNER_MESSAGES * 4,
        select: { id: true, blocks: true },
      });
      const kept: string[] = [];
      for (const row of rows) {
        const read = readMessageBlocks(row);
        // A message that lost entries may have lost the owner's limits, so the reviewer gets no
        // earlier messages rather than a partial history that reads as permission.
        if (!read.intact) return [];
        const text = read.blocks
          .flatMap((block) => (block.kind === "text" ? [block.text] : []))
          .join("\n");
        if (text.trim()) kept.push(text);
        if (kept.length === REVIEW_OWNER_MESSAGES) break;
      }
      return kept.reverse();
    })();
    return earlierOwnerMessagesPromise;
  };
  let trustedSitesPromise: Promise<Set<string>> | undefined;
  const loadTrustedSites = () => {
    trustedSitesPromise ??= deps.prisma.externalEffect
      .findMany({
        where: {
          runId,
          kind: { in: [...SITE_SENDING_TOOLS] },
          status: { in: PASSED_EFFECT_STATUSES },
        },
        select: { id: true, request: true, reviewDecision: true },
      })
      .then(async (rows) => {
        const sites = sitesInText(await loadOwnerWords());
        for (const row of rows) {
          // Auto Review passed that one URL on what it carried; the owner never gave the site.
          if (row.reviewDecision === "pass") continue;
          const url = savedFetchUrl(row);
          const site = typeof url === "string" ? urlSite(url) : undefined;
          if (site) sites.add(site);
        }
        return sites;
      });
    return trustedSitesPromise;
  };
  const routineNamesNewSite = async (prompt: string) => {
    const trusted = await loadTrustedSites();
    const rules = await loadApprovalRules();
    return [...sitesInText(prompt)].some(
      (site) => !trusted.has(site) && !siteAlwaysAllowed(rules, site),
    );
  };
  let trustedConnectorsPromise: Promise<Set<string>> | undefined;
  const loadTrustedConnectors = () => {
    const providers = connectedPlugins.map((plugin) => plugin.provider);
    trustedConnectorsPromise ??= deps.prisma.externalEffect
      .findMany({
        where: { runId, status: { in: PASSED_EFFECT_STATUSES } },
        select: { kind: true, request: true, batchActions: true },
      })
      .then(
        (rows) =>
          new Set(
            rows
              .filter((row) => !BUILTIN_AGENT_TOOL_NAMES.has(row.kind))
              .flatMap((row) =>
                connectorTrustKeys(
                  storedBatchActions(row.batchActions),
                  boundDirectApprovalDetails(row.request, CATALOG_APPROVAL_TOOL)?.route ??
                    catalogApprovalDetails(row.request, CATALOG_APPROVAL_TOOL)?.route,
                  connectorKindFromToolName(row.kind, providers),
                  providers,
                ),
              ),
          ),
      );
    return trustedConnectorsPromise;
  };
  // Channel and webhook text this run took in mid-turn is not the owner's. Rows queued
  // before origins were recorded are recognized by their channel message.
  const receivedOutsideMessage = async () =>
    Boolean(
      await deps.prisma.steeringMessage.findFirst({
        where: {
          runId,
          claimedAt: { not: null },
          OR: [
            { originTrigger: { not: null } },
            { message: { blocks: { array_contains: [{ kind: "channel_message" }] } } },
          ],
        },
        select: { id: true },
      }),
    );
  return {
    loadApprovalRules,
    loadApprovalModel,
    loadAutoReviewPreference,
    loadOwnerWords,
    loadEarlierOwnerMessages,
    loadTrustedSites,
    routineNamesNewSite,
    loadTrustedConnectors,
    receivedOutsideMessage,
  };
}
