import type { DashboardAiUsage } from "@rakazo/contracts";
import { MESSAGING_EMAIL_SUFFIX } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { Prisma } from "@rakazo/db";

type Window = { from: Date; through: Date };
type ModelRow = {
  source: DashboardAiUsage["modelSources"][number]["source"] | null;
  provider: string | null;
  model: string | null;
  calls: bigint;
  accounts: bigint;
  measuredCalls: bigint;
  reportedTokens: bigint;
};
type VoiceRow = Omit<DashboardAiUsage["voice"][number], "calls" | "accounts" | "measuredCalls"> & {
  provider: string | null;
  calls: bigint;
  accounts: bigint;
  measuredCalls: bigint;
};

export async function deploymentAiUsage(
  prisma: PrismaClient,
  { from, through }: Window,
  userId?: string,
) {
  const accountScope = userId
    ? Prisma.sql`u.id = ${userId}`
    : Prisma.sql`right(lower(u.email), length(${MESSAGING_EMAIL_SUFFIX})) <> ${MESSAGING_EMAIL_SUFFIX}`;
  const [modelRows, voiceRows] = await Promise.all([
    prisma.$queryRaw<ModelRow[]>`
      WITH model_usage AS (
        SELECT m."userId", m.provider, m.model, m."totalTokens",
          CASE
            WHEN m."fundingSource" = 'operator' THEN 'operations'
            WHEN m.billing = 'deployment' THEN 'taskilo'
            WHEN m.billing = 'credits' THEN 'credits'
            WHEN m.billing IN ('subscription', 'api_key', 'custom_endpoint', 'organization')
              THEN 'customer'
            ELSE 'unattributed'
          END AS source
        FROM usage_records m JOIN "user" u ON u.id = m."userId"
        WHERE m."createdAt" BETWEEN ${from} AND ${through}
          AND ${accountScope}
      ), totals AS (
        SELECT source, provider, model,
          count(*) AS calls, count(DISTINCT "userId") AS accounts,
          count("totalTokens") AS "measuredCalls",
          coalesce(sum("totalTokens"), 0) AS "reportedTokens"
        FROM model_usage
        GROUP BY GROUPING SETS ((source, provider, model), (source))
        UNION ALL
        SELECT NULL, NULL, NULL, count(*), count(DISTINCT "userId"), 0, 0
        FROM model_usage
        WHERE source <> 'operations'
      )
      SELECT source, provider, model, calls, accounts, "measuredCalls", "reportedTokens"
      FROM totals
      ORDER BY source, provider IS NOT NULL, calls DESC, provider, model
    `,
    prisma.$queryRaw<VoiceRow[]>`
      WITH speech AS (
        SELECT 'taskilo' AS source, c."userId", c.provider, c.operation,
          coalesce(c."observedModel", c.model) AS model,
          coalesce(c."observedUnit", c.unit) AS unit,
          CASE WHEN c.units >= 0 AND c.units < 'Infinity'::float8 THEN c.units END AS units
        FROM speech_costs c JOIN "user" u ON u.id = c."userId"
        WHERE c."createdAt" BETWEEN ${from} AND ${through} AND ${accountScope}
        UNION ALL
        SELECT 'customer' AS source, c."userId", c.provider, c.operation, c.model, c.unit, c.units
        FROM voice_connection_usage c JOIN "user" u ON u.id = c."userId"
        WHERE c."createdAt" BETWEEN ${from} AND ${through} AND ${accountScope}
      )
      SELECT source, provider, model, operation, unit, count(*) AS calls,
        count(DISTINCT "userId") AS accounts, count(units) AS "measuredCalls",
        coalesce(sum(units), 0) AS "reportedUnits"
      FROM speech
      GROUP BY GROUPING SETS ((source, provider, model, operation, unit), (source))
      ORDER BY source, calls DESC, provider, operation, model, unit
    `,
  ]);
  const usage: DashboardAiUsage = { modelSources: [], models: [], voiceSources: [], voice: [] };
  let modelCalls = 0;
  let modelUsers = 0;
  for (const {
    source,
    provider,
    model,
    calls,
    accounts,
    measuredCalls,
    reportedTokens,
  } of modelRows) {
    if (source === null) {
      modelCalls = Number(calls);
      modelUsers = Number(accounts);
      continue;
    }
    const counts = {
      source,
      calls: Number(calls),
      accounts: Number(accounts),
      measuredCalls: Number(measuredCalls),
      reportedTokens: Number(reportedTokens),
    };
    if (provider === null || model === null) usage.modelSources.push(counts);
    else usage.models.push({ ...counts, provider, model });
  }
  for (const { calls, accounts, measuredCalls, ...row } of voiceRows) {
    const counts = { calls: Number(calls), accounts: Number(accounts) };
    if (row.provider === null) usage.voiceSources.push({ source: row.source, ...counts });
    else
      usage.voice.push({
        ...row,
        ...counts,
        provider: row.provider,
        measuredCalls: Number(measuredCalls),
      });
  }
  return { usage, modelCalls, modelUsers };
}
