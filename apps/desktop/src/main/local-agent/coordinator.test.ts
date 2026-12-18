import { createPublicKey, verify } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LocalAgentEvent, LocalAgentHostCommand } from "@rakazo/contracts";
import { localAgentPairingProofMessage } from "@rakazo/contracts";
import { afterEach, expect, it } from "vitest";
import type { HostBridgeOptions } from "./bridge.js";
import type { LocalAgentEncryptedStorage } from "./coordinator.js";
import { EncryptedLocalAgentStore, LocalAgentCoordinator } from "./coordinator.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const encryption: LocalAgentEncryptedStorage = {
  available: () => true,
  encrypt: (value) => Buffer.from(`sealed:${Buffer.from(value).toString("base64")}`),
  decrypt: (value) => Buffer.from(Buffer.from(value).toString().slice(7), "base64").toString(),
};

it("pairs, reports runtimes, dispatches a command and durably uploads normalized events", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "taskilo-coordinator-"));
  roots.push(root);
  const filename = path.join(root, "credentials.bin");
  const timestamp = "2026-10-19T12:00:00.000Z";
  const runId = "run-1";
  const received: unknown[] = [];
  const handled: LocalAgentHostCommand[] = [];
  let bridgeOptions: HostBridgeOptions | null = null;
  let events: LocalAgentEvent[] = [];
  const command: LocalAgentHostCommand = {
    protocolVersion: 1,
    deviceId: "device-1",
    runId,
    sequence: 1,
    timestamp,
    type: "run.start",
    payload: {
      scope: {
        accountId: "account-1",
        workspaceId: "space-1",
        botId: "bot-1",
        conversationId: "thread-1",
        hostId: "device-1",
        runtimeId: "codex",
        folderGrantId: "grant-1",
        runId,
      },
      prompt: "Inspect the project",
      nativeSessionId: null,
      policy: { sandbox: "workspace-write", network: "deny", approval: "required" },
    },
  };
  let commandsSent = false;
  const request = async (pathname: string, options: { body?: unknown } = {}) => {
    if (pathname.endsWith("/pairing-context"))
      return Response.json({ accountId: "account-1", workspaceId: "space-1" });
    if (pathname.endsWith("/devices")) {
      const body = options.body as Record<string, unknown>;
      const publicKey = String(body.publicKey);
      expect(
        verify(
          null,
          Buffer.from(
            localAgentPairingProofMessage(
              { accountId: "account-1", workspaceId: "space-1" },
              publicKey,
              String(body.timestamp),
            ),
          ),
          createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" }),
          Buffer.from(String(body.proof), "base64"),
        ),
      ).toBe(true);
      return Response.json(
        {
          device: { hostId: "device-1" },
          credential: "x".repeat(43),
          expiresAt: "2026-11-19T12:00:00.000Z",
          nextPresenceSequence: 1,
        },
        { status: 201 },
      );
    }
    if (pathname.endsWith("/bridge/state"))
      return Response.json({ nextPresenceSequence: 1, runs: [] });
    if (pathname.endsWith("/bridge/commands")) {
      if (commandsSent) return Response.json({ commands: [], runs: [] });
      commandsSent = true;
      return Response.json({ commands: [command], runs: [] });
    }
    if (pathname.endsWith("/bridge/events")) {
      received.push(options.body);
      return Response.json({
        acceptedSequence: (options.body as { sequence: number }).sequence,
        duplicate: false,
      });
    }
    if (pathname.endsWith("/bridge/grants"))
      return Response.json(
        { id: "grant-1", hostId: "device-1", botId: "bot-1", displayName: "project" },
        { status: 201 },
      );
    throw new Error(`Unexpected request: ${pathname}`);
  };
  const coordinator = new LocalAgentCoordinator({
    origin: "http://127.0.0.1:5173",
    appVersion: "0.2.0",
    platform: "darwin",
    hostName: "Test Mac",
    store: new EncryptedLocalAgentStore(filename, encryption),
    request,
    background: false,
    now: () => new Date(timestamp),
    selectFolder: async (id) => ({
      id,
      canonicalPath: path.join(root, "project"),
      device: 10,
      inode: 20,
    }),
    bridgeFactory: (options) => {
      bridgeOptions = options;
      return {
        detect: async (runtime) => ({
          runtimeId: runtime,
          status: "ready",
          version: "1.0.0",
          authentication: "authenticated",
          capabilities: [],
          checkedAt: timestamp,
        }),
        handle: async (value) => {
          handled.push(value);
          events = (["run.started", "run.completed"] as const).map((type, index) => ({
            runId,
            hostId: "device-1",
            runtimeId: "codex",
            sequence: index + 1,
            timestamp,
            type,
            payload: {},
          }));
          for (const event of events) options.onEvent?.(event);
        },
        eventsAfter: (_id, sequence) => events.filter((event) => event.sequence > sequence),
        acknowledge: (_id, sequence) => {
          events = events.filter((event) => event.sequence > sequence);
        },
        shutdown: async () => undefined,
      };
    },
  });

  await expect(coordinator.pair("space-1")).resolves.toMatchObject({
    status: "online",
    deviceId: "device-1",
  });
  expect(handled).toEqual([command]);
  expect(received).toHaveLength(3);
  expect((received[0] as { type: string }).type).toBe("host.heartbeat");
  expect((received[0] as { payload: { runtimes: unknown[] } }).payload.runtimes).toHaveLength(2);
  expect(received.slice(1).map((item) => (item as { type: string }).type)).toEqual([
    "run.event",
    "run.event",
  ]);

  await expect(coordinator.selectFolder({ botId: "bot-1", spaceId: "space-1" })).resolves.toEqual({
    id: "grant-1",
    hostId: "device-1",
    displayName: "project",
  });
  expect(bridgeOptions).not.toBeNull();
  await expect(bridgeOptions!.resolveGrant(command.payload.scope)).resolves.toMatchObject({
    id: "grant-1",
    canonicalPath: path.join(root, "project"),
  });

  const encrypted = await readFile(filename, "utf8");
  expect(encrypted).not.toContain("x".repeat(43));
  expect(encrypted).not.toContain(path.join(root, "project"));
  expect((await stat(filename)).mode & 0o777).toBe(0o600);
  await coordinator.shutdown();
});

it("fails closed when operating-system credential encryption is unavailable", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "taskilo-coordinator-"));
  roots.push(root);
  const coordinator = new LocalAgentCoordinator({
    origin: "https://staging.taskilo.ai",
    appVersion: "0.2.0",
    platform: "linux",
    store: new EncryptedLocalAgentStore(path.join(root, "credentials.bin"), {
      ...encryption,
      available: () => false,
    }),
    background: false,
    request: async () => Response.json({ accountId: "account-1", workspaceId: "space-1" }),
    selectFolder: async () => null,
  });
  await expect(coordinator.state("space-1")).resolves.toMatchObject({
    status: "unavailable",
    message: "Secure credential storage is unavailable",
  });
});
