import type {
  LocalAgentCapabilities,
  LocalAgentRuntimeId,
  LocalAgentStartRequest,
} from "@rakazo/contracts/local-agent";

import {
  LocalAgentRuntimeIdSchema,
  LocalAgentStartRequestSchema,
} from "@rakazo/contracts/local-agent";

import * as z from "zod";

/** Pure boundary: detection and process execution are supplied by the host. */
export interface LocalAgentInvocation extends LocalAgentStartRequest {
  workingDirectory: string;
  nativeSessionId: string | null;
}

export interface LocalAgentInvocationPlan {
  args: readonly string[];
  promptViaStdin: true;
  environmentAllowlist: readonly string[];
}

export interface LocalAgentProbe {
  args: readonly string[];
  timeoutMs: number;
}

export interface LocalAgentRuntimeDefinition {
  id: LocalAgentRuntimeId;
  displayName: string;
  executableNames: readonly string[];
  versionArgs: readonly string[];
  authenticationProbe?: LocalAgentProbe;
  capabilityProbe?: LocalAgentProbe;
  modelDiscoveryProbe?: LocalAgentProbe;
  streamFormat: string;
  supportsResume: boolean;
  supportsCancellation: boolean;
  buildInvocation(input: LocalAgentInvocation): LocalAgentInvocationPlan;
  parseVersion(output: string): string | null;
  parseAuthentication?(
    output: string,
    exitCode: number,
  ): "authenticated" | "unauthenticated" | "unknown";
  parseCapabilities?(output: string): LocalAgentCapabilities;
  parseModels?(output: string): readonly string[];
}

const argument = z
  .string()
  .max(4096)
  .refine((value) => !value.includes("\0"));

const args = z.array(argument).min(1).max(128);

const probe = z.strictObject({ args, timeoutMs: z.number().int().min(1).max(60000) });

const definitionSchema = z.strictObject({
  id: LocalAgentRuntimeIdSchema,
  displayName: z.string().min(1).max(256),
  executableNames: z
    .array(
      z
        .string()
        .min(1)
        .max(256)
        .regex(/^[\w.-]+$/),
    )
    .min(1)
    .max(16),
  versionArgs: args,
  authenticationProbe: probe.optional(),
  capabilityProbe: probe.optional(),
  modelDiscoveryProbe: probe.optional(),
  streamFormat: z.string().min(1).max(128),
  supportsResume: z.boolean(),
  supportsCancellation: z.boolean(),
  buildInvocation: z.custom<LocalAgentRuntimeDefinition["buildInvocation"]>(
    (value) => typeof value === "function",
  ),
  parseVersion: z.custom<LocalAgentRuntimeDefinition["parseVersion"]>(
    (value) => typeof value === "function",
  ),
  parseAuthentication: z
    .custom<NonNullable<LocalAgentRuntimeDefinition["parseAuthentication"]>>(
      (value) => typeof value === "function",
    )
    .optional(),
  parseCapabilities: z
    .custom<NonNullable<LocalAgentRuntimeDefinition["parseCapabilities"]>>(
      (value) => typeof value === "function",
    )
    .optional(),
  parseModels: z
    .custom<NonNullable<LocalAgentRuntimeDefinition["parseModels"]>>(
      (value) => typeof value === "function",
    )
    .optional(),
});

export class LocalAgentRuntimeRegistry {
  private readonly definitions = new Map<LocalAgentRuntimeId, LocalAgentRuntimeDefinition>();
  constructor(definitions: readonly LocalAgentRuntimeDefinition[]) {
    for (const input of definitions) {
      const definition = definitionSchema.safeParse(input);
      if (!definition.success) throw new Error("Invalid local-agent runtime definition");
      if (this.definitions.has(definition.data.id))
        throw new Error("Duplicate local-agent runtime ID");
      // Clone and freeze metadata so a caller cannot change the registered boundary.
      const entry = definition.data;
      Object.freeze(entry.executableNames);
      Object.freeze(entry.versionArgs);
      for (const value of [
        entry.authenticationProbe,
        entry.capabilityProbe,
        entry.modelDiscoveryProbe,
      ]) {
        if (value) {
          Object.freeze(value.args);
          Object.freeze(value);
        }
      }
      this.definitions.set(entry.id, Object.freeze(entry));
    }
  }
  get(id: string): LocalAgentRuntimeDefinition {
    const parsed = LocalAgentRuntimeIdSchema.safeParse(id);
    const definition = parsed.success ? this.definitions.get(parsed.data) : undefined;
    if (!definition) throw new Error("Unknown local-agent runtime ID");
    return definition;
  }
  list(): readonly LocalAgentRuntimeDefinition[] {
    return [...this.definitions.values()];
  }
}

// CLI authentication is read from its local credential store. Never pass API
// keys, tokens, cloud credentials, or arbitrary parent environment variables.
const allowedEnvironmentNames = new Set([
  "PATH",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "TMPDIR",
  "TMP",
  "TEMP",
  "SYSTEMROOT",
  "SystemRoot",
  "WINDIR",
  "COMSPEC",
  "LANG",
  "LC_ALL",
  "TERM",
]);

const invocationSchema = LocalAgentStartRequestSchema.extend({
  workingDirectory: z
    .string()
    .min(1)
    .max(4096)
    .refine((value) => !value.includes("\0")),
  nativeSessionId: z.string().min(1).max(512).nullable(),
});

const invocationPlanSchema = z.strictObject({
  args: z.array(argument).max(128),
  promptViaStdin: z.literal(true),
  environmentAllowlist: z
    .array(z.string().refine((name) => allowedEnvironmentNames.has(name)))
    .max(32),
});

/** Validates the data returned by a provider definition without spawning a process.
 * Host code still resolves a canonical folder grant, filters environment values,
 * uses shell=false and delivers the prompt on stdin.
 */
export function buildLocalAgentInvocation(
  registry: LocalAgentRuntimeRegistry,
  input: LocalAgentInvocation,
): LocalAgentInvocationPlan {
  const validatedInput = invocationSchema.safeParse(input);
  if (!validatedInput.success) throw new Error("Invalid local-agent invocation input");
  input = validatedInput.data;
  const definition = registry.get(input.scope.runtimeId);
  if (input.nativeSessionId !== null && !definition.supportsResume) {
    throw new Error("Local-agent runtime cannot resume sessions");
  }
  let candidate: unknown;
  try {
    candidate = definition.buildInvocation(input);
  } catch {
    throw new Error("Invalid local-agent invocation plan");
  }
  const result = invocationPlanSchema.safeParse(candidate);
  if (
    !result.success ||
    result.data.args.some(
      (arg) => arg === input.prompt || (input.prompt.length >= 32 && arg.includes(input.prompt)),
    )
  ) {
    throw new Error("Invalid local-agent invocation plan");
  }
  return result.data;
}

import type { AgentRuntime } from "@rakazo/adapter-kit";

import type { PrismaClient } from "@rakazo/db";

import { personalCliAccessCheck } from "./personal-access.js";

import { personalCliRuntime } from "./personal-cli-runtime.js";

export function cliModelRuntime(
  env: {
    defaultProvider: string;
    defaultModel: string;
    deploymentModelConfigured: boolean;
  },
  runtime: AgentRuntime,
  deps: {
    prisma: PrismaClient;
    billingEnabled?: boolean;
  },
): AgentRuntime {
  if (!env.deploymentModelConfigured) return runtime;
  const throughCli = personalCliRuntime(
    env.defaultProvider,
    env.defaultModel,
    personalCliAccessCheck(deps),
  );
  return throughCli ? throughCli(runtime) : runtime;
}
