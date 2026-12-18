import type { ComputerRuntimeState, ComputerSize } from "@rakazo/contracts";

import type {
  AdapterContext,
  AdapterDescriptor,
  CommandRequest,
  ComputerActionRequest,
  ComputerActionResult,
  ComputerFileEntry,
  ComputerInput,
  ComputerObservation,
  ComputerRef,
  ControlLeaseRef,
  PageBrowserCommand,
  PageBrowserResult,
  PortableFile,
  ProcessEvent,
  SandboxCapabilities,
  ScreenRequest,
  ScreenSession,
  SnapshotRef,
  StreamedPortableFile,
  TerminalRequest,
  UnreferencedMachine,
  WorkspaceDirectoryRequest,
  WorkspaceExportLimits,
} from "./types.js";

export interface SandboxProvider {
  /** Providers tied to one external desktop reject references belonging to another connection. */
  ownsReference?(computer: Pick<ComputerRef, "kind" | "providerRef">): boolean;

  /** True when every running minute is billed, so the active-lifetime cap applies. */
  billsWhileRunning?(computer: Pick<ComputerRef, "kind">): boolean;

  /** Whether the provider running this computer keeps its disk when it stops. */
  keepsHome?(computer: ComputerRef): Promise<boolean>;

  describe(): AdapterDescriptor<SandboxCapabilities>;

  /** Read-only, live permissions/capabilities for this exact execution target. */
  runtimeState?(computer: ComputerRef, context: AdapterContext): Promise<ComputerRuntimeState>;

  /** Workspace directory operations for hosts without the standard Unix command tools. */
  workspaceDirectories?(
    computer: ComputerRef,
    request: WorkspaceDirectoryRequest,
    context: AdapterContext,
  ): Promise<string[]>;

  /** Native command environment; omitted for providers with a fixed container environment. */
  environment?(
    computer: ComputerRef,
    context: AdapterContext,
  ): Promise<
    | {
        platform: string;
        home: string;
        shell: string;
      }
    | undefined
  >;

  /** Optional live browser on the same leased screen as observe/act. */
  pageBrowser?(
    computer: ComputerRef,
    request: PageBrowserCommand,
    context: AdapterContext,
  ): Promise<PageBrowserResult>;

  /** Allocate or reconnect the computer, returning its reference before fallible setup. */
  /** Allocate or reconnect the computer, returning its reference before fallible setup. */
  provision(
    request: {
      botId: string;
      homePath: string;
      providerRef?: string;
      providerKind?: ComputerRef["kind"];
      /**
       * When the saved workspace a replacement would restore was read from the computer. A
       * provider that can only bring `providerRef` back from an older snapshot of its own
       * reports it gone instead, so the newer save wins.
       */
      savedAt?: Date;
      /**
       * The size to start at. A computer already running keeps its size; without one, a stopped
       * computer resumes at its current size and a new one starts at the standard size. A size
       * the provider cannot move to throws `SandboxSizeUnavailableError`.
       */
      size?: ComputerSize;
      /**
       * The owner's IANA time zone (`Europe/Warsaw`) and app language (`pl`, `pt-BR`), for the
       * computer's clock and browser. Absent when unknown: the provider keeps its defaults.
       * Values are not validated here; a provider ignores one it cannot use.
       */
      timezone?: string;
      language?: string;
    },
    context: AdapterContext,
  ): Promise<ComputerRef>;

  /**
   * The kind provision() would return now, without starting anything. Only providers that
   * choose between kinds at provision time implement it. `homeKey` names the computer when the
   * choice can depend on whose it is.
   */
  provisionKind?(homeKey?: string): Promise<ComputerRef["kind"]>;

  /** Read-only probe: true only when this exact reference is already running. */
  /**
   * Read-only probe that never starts or resumes anything. Resolves true only when the provider
   * reports this exact reference running, and false only when it reports it not running or gone;
   * throws when it cannot tell.
   */
  isRunning?(computer: ComputerRef, context: AdapterContext): Promise<boolean>;

  /**
   * Read-only probe: true only when the provider already holds this reference stopped with its
   * disk kept, so it resumes as it was without anything running now.
   */
  isStopped?(computer: ComputerRef, context: AdapterContext): Promise<boolean>;

  /** True only when this computer currently mounts the server's home directory. */
  hasMountedHome?(computer: ComputerRef, context: AdapterContext): Promise<boolean>;

  /** Perform idempotent provider setup after the lifecycle has captured the reference. */
  prepare(computer: ComputerRef, context: AdapterContext): Promise<void>;

  execute(
    computer: ComputerRef,
    request: CommandRequest,
    context: AdapterContext,
  ): AsyncIterable<ProcessEvent>;

  /** Cancel only this run’s native commands; other providers may use a sandbox-scoped fallback. */
  cancelRunWork?(
    computer: ComputerRef,
    computerId: string,
    runId: string,
    context: AdapterContext,
  ): Promise<void>;

  inspectBackgroundWork?(
    computer: ComputerRef,
    markerId: string,
    context: AdapterContext,
  ): Promise<"active" | "idle" | "unknown">;

  connectScreen(
    computer: ComputerRef,
    request: ScreenRequest,
    context: AdapterContext,
  ): Promise<ScreenSession>;

  /** Open a user shell bound to the current control lease; it closes when control is released. */
  /** Open a user shell bound to the current control lease; it closes when control is released. */
  connectTerminal?(
    computer: ComputerRef,
    request: TerminalRequest,
    context: AdapterContext,
  ): Promise<{
    url: string;
    headers?: Record<string, string>;
  }>;

  setScreenControl?(
    computer: ComputerRef,
    interactive: boolean,
    context: AdapterContext,
    controlToken?: string,
  ): Promise<void>;

  sendInput(
    computer: ComputerRef,
    input: ComputerInput,
    lease: ControlLeaseRef,
    context: AdapterContext,
  ): Promise<void>;

  observe(computer: ComputerRef, context: AdapterContext): Promise<ComputerObservation>;

  act(
    computer: ComputerRef,
    request: ComputerActionRequest,
    context: AdapterContext,
  ): Promise<ComputerActionResult>;

  listFiles(
    computer: ComputerRef,
    path: string,
    context: AdapterContext,
  ): Promise<ComputerFileEntry[]>;

  readFile(
    computer: ComputerRef,
    path: string,
    context: AdapterContext,
    options?: {
      maxBytes?: number;
    },
  ): Promise<Uint8Array>;

  /** Reads a file from the disk a stopped computer would resume from, without starting it.
   * Returns undefined if the provider cannot verify or serve the file from that disk.
   */
  readStoppedFile?(
    computer: ComputerRef,
    path: string,
    context: AdapterContext,
    options: {
      maxBytes: number;
      savedAt?: Date;
    },
  ): Promise<Uint8Array | undefined>;

  writeFile(computer: ComputerRef, file: PortableFile, context: AdapterContext): Promise<void>;

  /** Large files may come as streams. A provider that lists first refuses `limits` up front. */
  exportWorkspace(
    computer: ComputerRef,
    context: AdapterContext,
    limits?: WorkspaceExportLimits,
  ): AsyncIterable<PortableFile | StreamedPortableFile>;

  importWorkspace(
    computer: ComputerRef,
    files: AsyncIterable<PortableFile>,
    context: AdapterContext,
  ): Promise<void>;

  snapshot(computer: ComputerRef, context: AdapterContext): Promise<SnapshotRef>;

  keepAlive?(computer: ComputerRef): Promise<void>;

  /** Drop a single-screen graphical claim for this bot so another Team bot can use the display. */
  releaseScreen?(computer: ComputerRef, context: AdapterContext): Promise<void>;

  /**
   * Stops the computer, keeping its disk where the provider can. `discardUnsaved` says nothing on
   * the computer can be read anymore: a provider that refuses to stop because it cannot save the
   * disk first stops anyway, keeping its last good copy.
   */
  stop(
    computer: ComputerRef,
    context: AdapterContext,
    options?: {
      discardUnsaved?: boolean;
    },
  ): Promise<void>;

  destroy(computer: ComputerRef, context: AdapterContext): Promise<void>;

  /**
   * Deletes a machine no stored computer points at, from its id alone. Resolves once it is gone,
   * which includes never having existed; rejects when the provider could not be asked.
   */
  deleteMachine?(machine: UnreferencedMachine, signal: AbortSignal): Promise<void>;
}

/**
 * Where a provider records the machines no stored computer points at, so that one it could not
 * delete, or one left by a process that died, is deleted later. Supplied where providers are
 * built; a provider built without it only deletes and logs.
 */
export interface UnreferencedMachineRecords {
  /** Records the machine, or moves its record: it is deleted at `deleteAt` unless a computer stores it first. */
  record(machine: UnreferencedMachine, deleteAt: Date): Promise<void>;
  /** Drops the record of a machine that is gone. */
  clear(machine: UnreferencedMachine): Promise<void>;
}
