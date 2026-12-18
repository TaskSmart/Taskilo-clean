import type { UserDeviceList } from "@rakazo/contracts";
import {
  boundedSandboxCommandTimeoutMs,
  MAX_SANDBOX_COMMAND_TIMEOUT_MS,
} from "@rakazo/core/node/sandbox-command";

import { z } from "zod";

export const USER_DEVICE_MAX_MESSAGE_BYTES = 12 * 1024 * 1024 + 4096;

export const USER_DEVICE_MAX_CONCURRENT = 4;

import type { HostComputerRequest } from "./host-computer-protocol.js";
import { hostComputerRequest } from "./host-computer-protocol.js";

export const userDeviceRevokeReason = z.enum(["session-ended", "removed"]);

export type UserDeviceDisconnectReason = z.infer<typeof userDeviceRevokeReason>;

const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);

const base = { spaceId: id, botId: id, runId: id };

const coordinate = z.number().finite().min(0).max(100000);

/** Screen batches act only within the named app; they cannot launch another app or open a path. */
export const userComputerAction = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("key"),
    key: z.string().min(1).max(80),
    modifiers: z.array(z.string().min(1).max(24)).max(8).optional(),
  }),
  z.strictObject({
    kind: z.literal("pointer"),
    type: z.enum(["move", "down", "up", "click"]),
    x: coordinate,
    y: coordinate,
    button: z.enum(["left", "right"]).optional(),
  }),
  z.strictObject({ kind: z.literal("clipboard"), text: z.string().max(100000) }),
  z.strictObject({
    kind: z.literal("scroll"),
    direction: z.enum(["up", "down"]),
    amount: z.number().finite().positive().max(10000).optional(),
  }),
  z.strictObject({ kind: z.literal("wait"), ms: z.number().int().min(0).max(10000) }),
]);

const app = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[\p{L}\p{N} .&'+-]+$/u);

export const userComputerRequest = z.discriminatedUnion("method", [
  z.strictObject({ ...base, method: z.enum(["provision", "environment"]) }),
  z.strictObject({
    ...base,
    method: z.literal("execute"),
    command: z.strictObject({
      argv: z
        .array(z.string().max(1024 * 1024))
        .min(1)
        .max(1024),
      cwd: z.string().max(4096).optional(),
      timeoutMs: z.number().int().positive().max(MAX_SANDBOX_COMMAND_TIMEOUT_MS).optional(),
    }),
  }),
  z.strictObject({
    ...base,
    method: z.literal("screenObserve"),
    app,
    query: z.string().max(1000).optional(),
  }),
  z.strictObject({
    ...base,
    method: z.literal("screenAct"),
    app,
    actions: z.array(userComputerAction).min(1).max(24),
  }),
]);

export type UserComputerRequest = z.infer<typeof userComputerRequest>;

export const userDeviceFrame = z.union([
  z.strictObject({ value: z.unknown() }).refine((value) => Object.hasOwn(value, "value")),
  z.strictObject({ done: z.literal(true) }),
  z.strictObject({ heartbeat: z.literal(true) }),
  z.strictObject({ error: z.string().min(1).max(512) }),
]);

export type UserDeviceFrame = z.infer<typeof userDeviceFrame>;

export const USER_DEVICE_REVOKED_HEADER = "x-taskilo-device-revoked";

export type UserDeviceRevokeReason = z.infer<typeof userDeviceRevokeReason>;

export const userDeviceServerMessage = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("request"), id, request: hostComputerRequest }),
  z.strictObject({ type: z.literal("cancel"), id }),
  z.strictObject({ type: z.literal("revoked"), reason: userDeviceRevokeReason.optional() }),
]);

export const userDeviceClientMessage = z.strictObject({
  type: z.literal("frame"),
  id,
  frame: userDeviceFrame,
});

export type UserDeviceClientMessage = z.infer<typeof userDeviceClientMessage>;

export function userComputerDeadlineMs(request: UserComputerRequest): number {
  return request.method === "execute"
    ? boundedSandboxCommandTimeoutMs(request.command.timeoutMs) + 30000
    : 120000;
}

export interface UserDevice {
  deviceId: string;
  name: string;
  platform: string;
  /** Only its screen is offered: commands there already run as the bot's own computer. */
  screenOnly?: boolean;
}

/** How runs reach the requesting user's connected device, from any API or worker process. */
export interface UserDeviceGateway {
  /** The earliest-paired connected computer when omitted; an explicit unavailable id never falls back. */
  connected(userId: string, deviceId?: string): Promise<UserDevice | null>;
  /** Paired, allowed computers, including connection status and the omitted-id binding. */
  list(userId: string): Promise<UserDeviceList["devices"]>;
  /** When the oldest device still paired was paired, connected or not; null when none is. */
  pairedSince(userId: string): Promise<Date | null>;
  /**
   * Streams HostComputerFrame values for one request. Throws when the device is offline,
   * revoked, or disconnects mid-request; a command is never retried after a lost response.
   * Pass `deviceId` to keep every request of one operation on the same computer.
   */
  request<T>(
    userId: string,
    request: HostComputerRequest,
    signal: AbortSignal,
    deviceId?: string,
  ): AsyncIterable<T>;
}
