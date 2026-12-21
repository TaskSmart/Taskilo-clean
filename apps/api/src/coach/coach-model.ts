import { randomUUID } from "node:crypto";
import type { AgentInputImage, AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import { aiRecipient } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import { ClientError, deadlineSignal, MISSING_MODEL_RUN_ERROR } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { memberHasModelAccess, recordUsage } from "@rakazo/db";

type Scope = Pick<Actor, "userId" | "spaceId"> & { botId: string };
interface ModelRequest<T> {
  operation: "meal" | "plan" | "diagram" | "ingredients" | "recipe";
  instructions: string;
  input: object;
  image?: AgentInputImage;
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } };
  failure: string;
  signal?: AbortSignal;
}

export type CoachModel = <T>(actor: Actor, botId: string, request: ModelRequest<T>) => Promise<T>;

export function createCoachModel(deps: {
  prisma: PrismaClient;
  runtime: AgentRuntime;
  resolveModel: (scope: Scope) => Promise<AgentRunRequest["model"]>;
  billingEnabled: boolean;
}): CoachModel {
  return async (
    actor,
    botId,
    { operation, instructions, input, image, schema, failure, signal },
  ) => {
    const scope = { userId: actor.userId, spaceId: actor.spaceId, botId };
    if (deps.billingEnabled && !(await memberHasModelAccess(deps.prisma, scope))) {
      throw new ClientError("FORBIDDEN", "Model access is required to use Coach AI.");
    }
    const model = await deps.resolveModel(scope).catch((error: unknown) => {
      if (!(error instanceof Error) || error.message !== MISSING_MODEL_RUN_ERROR) throw error;
      throw new ClientError("BAD_REQUEST", MISSING_MODEL_RUN_ERROR);
    });
    if (model.provider === "scripted" || deps.runtime.describe().capabilities.scripted)
      throw new ClientError("BAD_REQUEST", MISSING_MODEL_RUN_ERROR);
    const recipient = aiRecipient({
      provider: model.provider,
      baseUrl: model.baseUrl,
      use: "model",
    });
    if (recipient) {
      const consent = await deps.prisma.aiDataConsent.findUnique({
        where: {
          userId_spaceId_recipientKey: {
            userId: actor.userId,
            spaceId: actor.spaceId,
            recipientKey: recipient.key,
          },
        },
      });
      if (consent?.version !== AI_DISCLOSURE_VERSION)
        throw new ClientError("FORBIDDEN", "Allow Coach’s model to process this request first.");
    }

    const budget = deadlineSignal(operation === "plan" ? 90_000 : 45_000, signal);
    const id = `coach-${operation}:${randomUUID()}`;
    const onUsage: NonNullable<AgentRunRequest["onUsage"]> = async (event) => {
      await recordUsage(deps.prisma, event, { ...scope, operationId: id, operationKind: "answer" });
    };
    try {
      for await (const event of deps.runtime.run(
        {
          botId,
          threadId: id,
          runId: id,
          model: { ...model, maxTokens: Math.min(model.maxTokens ?? 2400, 2400) },
          history: [],
          tools: [],
          usageOperationKind: "answer",
          onUsage,
          instructions,
          prompt: JSON.stringify(input),
          currentTurnImages: image ? [image] : undefined,
          currentRunRequiresImageInput: Boolean(image),
        },
        { ...scope, operationId: id, traceId: id, signal: budget },
      )) {
        if (event.type === "usage" && !event.accounted) await onUsage(event);
        if (event.type !== "done") continue;
        budget.throwIfAborted();
        const text = (event.text ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/gi, "");
        const estimate = schema.safeParse(JSON.parse(text));
        if (estimate.success) return estimate.data;
        break;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      // Model errors may contain private inputs or credentials.
      throw new ClientError("SERVICE_UNAVAILABLE", failure);
    }
    throw new ClientError("SERVICE_UNAVAILABLE", failure);
  };
}
