import { createHash, createPrivateKey, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import path from "node:path";
import type {
  DesktopLocalAgentState,
  LocalAgentHostCommand,
  LocalAgentHostEnvelope,
  LocalAgentPresence,
  LocalAgentRuntimeRecord,
} from "@rakazo/contracts";
import {
  LOCAL_AGENT_HEARTBEAT_INTERVAL_MS,
  LOCAL_AGENT_PROTOCOL_VERSION,
  LocalAgentHostCommandSchema,
  localAgentPairingProofMessage,
} from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging";
import type { HostBridgeOptions } from "./bridge.js";
import { LocalAgentHostBridge } from "./bridge.js";
import { runtimeRecord } from "./discovery.js";
import type { FolderGrant } from "./folders.js";

const LOOP_INTERVAL_MS = 1_000;
const ROTATE_BEFORE_MS = 24 * 60 * 60_000;
const STATE_VERSION = 1;

interface StoredGrant {
  botId: string;
  displayName: string;
  folder: FolderGrant;
}

interface StoredIdentity {
  origin: string;
  accountId: string;
  workspaceId: string;
  publicKey: string;
  privateKey: string;
  deviceId: string | null;
  credential: string | null;
  credentialExpiresAt: string | null;
  nextPresenceSequence: number;
  grants: Record<string, StoredGrant>;
}

interface StoredState {
  version: typeof STATE_VERSION;
  identities: Record<string, StoredIdentity>;
}

export interface LocalAgentEncryptedStorage {
  available(): boolean;
  encrypt(value: string): Uint8Array;
  decrypt(value: Uint8Array): string;
}

export interface LocalAgentCredentialStore {
  load(): Promise<StoredState>;
  save(value: StoredState): Promise<void>;
}

interface HostBridge {
  detect(
    runtime: "codex" | "claude",
    refresh?: boolean,
  ): ReturnType<LocalAgentHostBridge["detect"]>;
  handle(command: LocalAgentHostCommand): Promise<void>;
  eventsAfter(runId: string, sequence: number): ReturnType<LocalAgentHostBridge["eventsAfter"]>;
  acknowledge(runId: string, sequence: number): void;
  shutdown(reason?: "bridge_shutdown" | "device_revoked"): Promise<void>;
}

interface PairingContext {
  accountId: string;
  workspaceId: string;
}

interface RequestOptions {
  method?: "GET" | "POST";
  body?: unknown;
  token?: string;
  spaceId?: string | null;
}

export interface LocalAgentCoordinatorOptions {
  origin: string;
  appVersion: string;
  platform: NodeJS.Platform;
  hostName?: string;
  store: LocalAgentCredentialStore;
  request(pathname: string, options?: RequestOptions): Promise<Response>;
  selectFolder(grantId: string): Promise<FolderGrant | null>;
  bridgeDataDirectory?: string;
  bridgeFactory?: (options: HostBridgeOptions) => HostBridge;
  now?: () => Date;
  background?: boolean;
}

function emptyState(): StoredState {
  return { version: STATE_VERSION, identities: {} };
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid response");
  return value as Record<string, unknown>;
}

function requiredString(value: unknown, maximum = 512): string {
  if (typeof value !== "string" || !value || value.length > maximum)
    throw new Error("Invalid response");
  return value;
}

function optionalSpaceId(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (
    typeof value !== "string" ||
    value.length > 256 ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(value)
  )
    throw new Error("Invalid workspace");
  return value;
}

function scopeKey(origin: string, context: PairingContext): string {
  return createHash("sha256")
    .update(JSON.stringify([origin, context.accountId, context.workspaceId]))
    .digest("hex");
}

function desktopOs(platform: NodeJS.Platform): LocalAgentPresence["os"] {
  if (platform === "darwin") return "macos";
  if (platform === "win32") return "windows";
  return "linux";
}

function safeOrigin(value: string): string {
  const url = new URL(value);
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  ) {
    throw new Error("Local agents require HTTPS or loopback");
  }
  return url.origin;
}

function pairingContext(value: unknown): PairingContext {
  const data = record(value);
  return {
    accountId: requiredString(data.accountId, 256),
    workspaceId: requiredString(data.workspaceId, 256),
  };
}

function privateIdentity(origin: string, context: PairingContext): StoredIdentity {
  const pair = generateKeyPairSync("ed25519");
  return {
    origin,
    ...context,
    publicKey: pair.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    privateKey: pair.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    deviceId: null,
    credential: null,
    credentialExpiresAt: null,
    nextPresenceSequence: 1,
    grants: {},
  };
}

function validStoredState(value: unknown): StoredState {
  const data = record(value);
  if (data.version !== STATE_VERSION) throw new Error("Unsupported local-agent state");
  const identities = record(data.identities);
  for (const [key, item] of Object.entries(identities)) {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid local-agent state");
    const identity = record(item);
    requiredString(identity.origin, 2_048);
    requiredString(identity.accountId, 256);
    requiredString(identity.workspaceId, 256);
    requiredString(identity.publicKey, 512);
    requiredString(identity.privateKey, 512);
    if (identity.deviceId !== null) requiredString(identity.deviceId, 256);
    if (identity.credential !== null) requiredString(identity.credential, 256);
    if (identity.credentialExpiresAt !== null) requiredString(identity.credentialExpiresAt, 64);
    if (
      !Number.isSafeInteger(identity.nextPresenceSequence) ||
      Number(identity.nextPresenceSequence) < 1
    )
      throw new Error("Invalid local-agent state");
    record(identity.grants);
  }
  return value as StoredState;
}

export class EncryptedLocalAgentStore implements LocalAgentCredentialStore {
  constructor(
    private readonly filename: string,
    private readonly encryption: LocalAgentEncryptedStorage,
  ) {}

  async load(): Promise<StoredState> {
    if (!this.encryption.available()) throw new Error("Secure credential storage is unavailable");
    try {
      const encrypted = await readFile(this.filename);
      return validStoredState(JSON.parse(this.encryption.decrypt(encrypted)));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyState();
      throw error;
    }
  }

  async save(value: StoredState): Promise<void> {
    if (!this.encryption.available()) throw new Error("Secure credential storage is unavailable");
    await mkdir(path.dirname(this.filename), { recursive: true, mode: 0o700 });
    const temporary = `${this.filename}.${process.pid}.${randomUUID()}.tmp`;
    const encrypted = this.encryption.encrypt(JSON.stringify(value));
    await writeFile(temporary, encrypted, { mode: 0o600 });
    await rename(temporary, this.filename);
    await chmod(this.filename, 0o600);
  }
}

/**
 * Account-scoped desktop transport. It owns credentials, native paths and subprocesses in the
 * main process; the renderer receives only bounded status and server-issued grant identifiers.
 */
export class LocalAgentCoordinator {
  private readonly origin: string;
  private readonly now: () => Date;
  private readonly bridgeFactory: (options: HostBridgeOptions) => HostBridge;
  private readonly background: boolean;
  private stateData: StoredState | null = null;
  private activeKey: string | null = null;
  private bridge: HostBridge | null = null;
  private loopAbort: AbortController | null = null;
  private loop: Promise<void> | null = null;
  private status: DesktopLocalAgentState = {
    status: "unpaired",
    deviceId: null,
    message: null,
  };
  private lastHeartbeatAt = 0;
  private readonly acknowledged = new Map<string, number>();
  private readonly pendingRuns = new Set<string>();
  private readonly nativeSessions = new Map<string, string>();
  private readonly uploads = new Map<string, Promise<void>>();

  constructor(private readonly options: LocalAgentCoordinatorOptions) {
    this.origin = safeOrigin(options.origin);
    this.now = options.now ?? (() => new Date());
    this.bridgeFactory = options.bridgeFactory ?? ((value) => new LocalAgentHostBridge(value));
    this.background = options.background ?? true;
  }

  publicState(): DesktopLocalAgentState {
    return structuredClone(this.status);
  }

  async state(spaceId?: string | null): Promise<DesktopLocalAgentState> {
    try {
      const context = await this.context(optionalSpaceId(spaceId));
      const identity = await this.identity(context, false);
      if (!identity?.credential || !identity.deviceId) {
        this.status = { status: "unpaired", deviceId: null, message: null };
        return this.publicState();
      }
      await this.activate(context, identity);
      return this.publicState();
    } catch (error) {
      this.status = {
        status: "unavailable",
        deviceId: null,
        message: error instanceof Error ? error.message : "Local agent is unavailable",
      };
      return this.publicState();
    }
  }

  async pair(spaceId?: string | null): Promise<DesktopLocalAgentState> {
    try {
      this.status = { status: "connecting", deviceId: null, message: null };
      const requestedSpace = optionalSpaceId(spaceId);
      const context = await this.context(requestedSpace);
      const identity = (await this.identity(context, true))!;
      const timestamp = this.now().toISOString();
      const proof = sign(
        null,
        Buffer.from(localAgentPairingProofMessage(context, identity.publicKey, timestamp), "utf8"),
        createPrivateKey({
          key: Buffer.from(identity.privateKey, "base64"),
          format: "der",
          type: "pkcs8",
        }),
      ).toString("base64");
      const response = await this.options.request("/api/v1/local-agent/devices", {
        method: "POST",
        spaceId: requestedSpace,
        body: {
          publicKey: identity.publicKey,
          name: (this.options.hostName ?? hostname()).slice(0, 256) || "Taskilo desktop",
          os: desktopOs(this.options.platform),
          appVersion: this.options.appVersion,
          protocolVersion: LOCAL_AGENT_PROTOCOL_VERSION,
          timestamp,
          proof,
        },
      });
      const data = record(await this.responseJson(response));
      const device = record(data.device);
      identity.deviceId = requiredString(device.hostId, 256);
      identity.credential = requiredString(data.credential, 256);
      identity.credentialExpiresAt = requiredString(data.expiresAt, 64);
      identity.nextPresenceSequence = Number(data.nextPresenceSequence);
      if (!Number.isSafeInteger(identity.nextPresenceSequence) || identity.nextPresenceSequence < 1)
        throw new Error("Invalid pairing response");
      await this.save();
      await this.activate(context, identity, true);
      return this.publicState();
    } catch (error) {
      this.status = {
        status: "offline",
        deviceId: null,
        message: error instanceof Error ? error.message : "Could not pair this computer",
      };
      return this.publicState();
    }
  }

  async refresh(spaceId?: string | null): Promise<DesktopLocalAgentState> {
    const current = await this.state(spaceId);
    if (current.deviceId && this.bridge)
      await bestEffort("coordinator synchronize", this.synchronize(true));
    return this.publicState();
  }

  async selectFolder(input: { botId: string; spaceId?: string | null }) {
    const botId = requiredString(input.botId, 256);
    const current = await this.state(input.spaceId);
    if (!current.deviceId || !this.bridge) throw new Error("Pair this computer first");
    const identity = this.activeIdentity();
    const selected = await this.options.selectFolder(randomUUID());
    if (!selected) return null;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([selected.canonicalPath, selected.device, selected.inode]))
      .digest("hex");
    const displayName = path.basename(selected.canonicalPath).slice(0, 256) || "Project";
    const response = await this.bridgeRequest("/api/v1/local-agent/bridge/grants", identity, {
      method: "POST",
      body: { botId, fingerprint, displayName },
    });
    const grant = record(await this.responseJson(response));
    const id = requiredString(grant.id, 256);
    identity.grants[id] = {
      botId,
      displayName,
      folder: { ...selected, id },
    };
    await this.save();
    return { id, hostId: identity.deviceId!, displayName };
  }

  async shutdown(reason: "bridge_shutdown" | "device_revoked" = "bridge_shutdown") {
    this.loopAbort?.abort();
    if (this.loop) await bestEffort("stop local agent loop", this.loop);
    this.loopAbort = null;
    this.loop = null;
    if (this.bridge) await bestEffort("coordinator shutdown", this.bridge.shutdown(reason));
    this.bridge = null;
    this.activeKey = null;
  }

  /** One bounded transport cycle, public for deterministic integration tests. */
  async synchronize(refreshRuntimes = false): Promise<void> {
    const identity = this.activeIdentity();
    await this.rotateIfNeeded(identity);
    if (
      refreshRuntimes ||
      this.now().getTime() - this.lastHeartbeatAt >= LOCAL_AGENT_HEARTBEAT_INTERVAL_MS
    )
      await this.heartbeat(identity, refreshRuntimes);
    await this.poll(identity);
    await this.flushPending();
  }

  private async context(spaceId: string | null): Promise<PairingContext> {
    const response = await this.options.request("/api/v1/local-agent/pairing-context", { spaceId });
    return pairingContext(await this.responseJson(response));
  }

  private async identity(context: PairingContext, create: boolean): Promise<StoredIdentity | null> {
    if (!this.stateData) this.stateData = await this.options.store.load();
    const key = scopeKey(this.origin, context);
    let identity = this.stateData.identities[key];
    if (!identity && create) {
      identity = privateIdentity(this.origin, context);
      this.stateData.identities[key] = identity;
      await this.save();
    }
    return identity ?? null;
  }

  private async activate(context: PairingContext, identity: StoredIdentity, immediate = false) {
    const key = scopeKey(this.origin, context);
    if (this.activeKey === key && this.bridge) {
      if (immediate) await this.synchronize(true);
      return;
    }
    await this.shutdown();
    if (!identity.deviceId || !identity.credential) return;
    this.activeKey = key;
    this.bridge = this.bridgeFactory({
      hostId: identity.deviceId,
      accountId: identity.accountId,
      workspaceId: identity.workspaceId,
      ...(this.options.bridgeDataDirectory
        ? { codexHome: path.join(this.options.bridgeDataDirectory, "codex") }
        : {}),
      resolveGrant: async (scope) => {
        const grant = identity.grants[scope.folderGrantId];
        return grant &&
          grant.botId === scope.botId &&
          scope.accountId === identity.accountId &&
          scope.workspaceId === identity.workspaceId &&
          scope.hostId === identity.deviceId
          ? grant.folder
          : null;
      },
      onEvent: (event) => {
        this.pendingRuns.add(event.runId);
        this.queueFlush(event.runId);
      },
      onSession: (scope, nativeSessionId) => {
        this.nativeSessions.set(scope.runId, nativeSessionId);
        this.queueFlush(scope.runId);
      },
    });
    this.status = { status: "connecting", deviceId: identity.deviceId, message: null };
    try {
      await this.restoreBridgeState(identity);
    } catch (error) {
      await bestEffort("coordinator shutdown", this.bridge.shutdown());
      this.bridge = null;
      this.activeKey = null;
      throw error;
    }
    if (immediate) await this.synchronize(true);
    if (this.background) this.startLoop();
  }

  private startLoop() {
    if (this.loop) return;
    const abort = new AbortController();
    this.loopAbort = abort;
    this.loop = (async () => {
      while (!abort.signal.aborted) {
        try {
          await this.synchronize();
          this.status = {
            status: "online",
            deviceId: this.activeIdentity().deviceId,
            message: null,
          };
        } catch (error) {
          this.status = {
            status: "offline",
            deviceId: this.activeIdentity().deviceId,
            message: error instanceof Error ? error.message : "Desktop bridge is offline",
          };
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, LOOP_INTERVAL_MS);
          abort.signal.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
      }
    })().finally(() => {
      this.loop = null;
    });
  }

  private async restoreBridgeState(identity: StoredIdentity) {
    const response = await this.bridgeRequest("/api/v1/local-agent/bridge/state", identity);
    const data = record(await this.responseJson(response));
    const next = Number(data.nextPresenceSequence);
    if (!Number.isSafeInteger(next) || next < 1) throw new Error("Invalid bridge state");
    identity.nextPresenceSequence = next;
    await this.save();
  }

  private async heartbeat(identity: StoredIdentity, refresh: boolean) {
    const bridge = this.bridge!;
    const runtimes: LocalAgentRuntimeRecord[] = await Promise.all(
      (["codex", "claude"] as const).map(async (runtime) =>
        runtimeRecord(await bridge.detect(runtime, refresh)),
      ),
    );
    const timestamp = this.now().toISOString();
    const presence: LocalAgentPresence = {
      hostId: identity.deviceId!,
      name: (this.options.hostName ?? hostname()).slice(0, 256) || "Taskilo desktop",
      os: desktopOs(this.options.platform),
      appVersion: this.options.appVersion,
      protocolVersion: LOCAL_AGENT_PROTOCOL_VERSION,
      state: "online",
      lastSeenAt: timestamp,
      revokedAt: null,
      runtimes,
    };
    const envelope: LocalAgentHostEnvelope = {
      protocolVersion: LOCAL_AGENT_PROTOCOL_VERSION,
      deviceId: identity.deviceId!,
      runId: null,
      sequence: identity.nextPresenceSequence,
      timestamp,
      type: "host.heartbeat",
      payload: presence,
    };
    const response = await this.bridgeRequest("/api/v1/local-agent/bridge/events", identity, {
      method: "POST",
      body: envelope,
    });
    const data = record(await this.responseJson(response));
    const accepted = Number(data.acceptedSequence);
    if (accepted !== identity.nextPresenceSequence)
      throw new Error("Heartbeat was not acknowledged");
    identity.nextPresenceSequence++;
    this.lastHeartbeatAt = this.now().getTime();
    this.status = { status: "online", deviceId: identity.deviceId, message: null };
    await this.save();
  }

  private async poll(identity: StoredIdentity) {
    const response = await this.bridgeRequest("/api/v1/local-agent/bridge/commands", identity);
    const data = record(await this.responseJson(response));
    if (!Array.isArray(data.commands)) throw new Error("Invalid command response");
    for (const value of data.commands) {
      const command = LocalAgentHostCommandSchema.parse(value);
      void bestEffort("coordinator handle", this.bridge!.handle(command));
    }
  }

  private queueFlush(runId: string) {
    const previous = this.uploads.get(runId) ?? Promise.resolve();
    const next = bestEffort(
      "coordinator next",
      previous.then(() => this.flushRun(this.activeIdentity(), runId)),
    ).finally(() => {
      if (this.uploads.get(runId) === next) this.uploads.delete(runId);
    });
    this.uploads.set(runId, next);
  }

  private async flushPending() {
    for (const runId of this.pendingRuns) {
      this.queueFlush(runId);
      await this.uploads.get(runId);
    }
  }

  private async flushRun(identity: StoredIdentity, runId: string) {
    const bridge = this.bridge;
    if (!bridge) return;
    let cursor = this.acknowledged.get(runId) ?? 0;
    for (const event of bridge.eventsAfter(runId, cursor)) {
      const nativeSessionId = this.nativeSessions.get(runId);
      const envelope: LocalAgentHostEnvelope = {
        protocolVersion: LOCAL_AGENT_PROTOCOL_VERSION,
        deviceId: identity.deviceId!,
        runId,
        sequence: event.sequence,
        timestamp: event.timestamp,
        type: "run.event",
        payload: event,
        ...(nativeSessionId ? { nativeSessionId } : {}),
      };
      const response = await this.bridgeRequest("/api/v1/local-agent/bridge/events", identity, {
        method: "POST",
        body: envelope,
      });
      const data = record(await this.responseJson(response));
      const accepted = Number(data.acceptedSequence);
      if (accepted !== event.sequence) throw new Error("Run event was not acknowledged");
      bridge.acknowledge(runId, accepted);
      this.acknowledged.set(runId, accepted);
      cursor = accepted;
    }
    if (!bridge.eventsAfter(runId, cursor).length) this.pendingRuns.delete(runId);
  }

  private async rotateIfNeeded(identity: StoredIdentity) {
    if (
      !identity.credentialExpiresAt ||
      Date.parse(identity.credentialExpiresAt) - this.now().getTime() > ROTATE_BEFORE_MS
    )
      return;
    const response = await this.bridgeRequest("/api/v1/local-agent/bridge/rotate", identity, {
      method: "POST",
    });
    const data = record(await this.responseJson(response));
    identity.credential = requiredString(data.credential, 256);
    identity.credentialExpiresAt = requiredString(data.expiresAt, 64);
    await this.save();
  }

  private bridgeRequest(pathname: string, identity: StoredIdentity, options: RequestOptions = {}) {
    if (!identity.credential) throw new Error("Computer is not paired");
    return this.options.request(pathname, { ...options, token: identity.credential });
  }

  private async responseJson(response: Response): Promise<unknown> {
    if (!response.ok) {
      let code = `Request failed (${response.status})`;
      try {
        const body = record(await response.json());
        const error = record(body.error);
        if (typeof error.code === "string") code = error.code;
      } catch {
        /* Keep the bounded status-only error. */
      }
      throw new Error(code);
    }
    return response.json();
  }

  private activeIdentity(): StoredIdentity {
    if (!this.stateData || !this.activeKey) throw new Error("Computer is not paired");
    const identity = this.stateData.identities[this.activeKey];
    if (!identity) throw new Error("Computer is not paired");
    return identity;
  }

  private save() {
    if (!this.stateData) throw new Error("Local-agent state was not loaded");
    return this.options.store.save(this.stateData);
  }
}
