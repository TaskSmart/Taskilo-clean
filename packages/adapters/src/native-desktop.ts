import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type {
  AdapterContext,
  ComputerActionRequest,
  ComputerActionResult,
  ComputerObservation,
} from "@rakazo/adapter-kit";
import type { ComputerRuntimeState } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging";
import {
  boundedComputerActions,
  computerObservation,
} from "./computers/screens/computer-support.js";

export interface NativeDesktopDriver {
  state(context: AdapterContext): Promise<ComputerRuntimeState>;
  observe(context: AdapterContext): Promise<ComputerObservation>;
  act(request: ComputerActionRequest, context: AdapterContext): Promise<ComputerActionResult>;
  setHumanControl(
    interactive: boolean,
    token: string | undefined,
    context: AdapterContext,
  ): Promise<void>;
  release(context: AdapterContext): Promise<void>;
}

export interface NativeWindow {
  id: number;
  application: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

type HelperResult = {
  screenCapture: boolean;
  accessibility: boolean;
  locked: boolean;
  window?: NativeWindow;
  image?: string;
  error?: string;
};

export async function withDesktopAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void bestEffort("native desktop with desktop abort", work);
    signal.throwIfAborted();
  }
  let abort!: () => void;
  const interrupted = new Promise<never>((_, reject) => {
    abort = () => reject(new Error("Mac operation cancelled."));
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([work, interrupted]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

/** Taskilo-owned helper over private stdio. No shell, network listener or clipboard storage. */
export class MacDesktopDriver implements NativeDesktopDriver {
  private owner: string | null = null;
  private humanToken: string | null = null;
  private buttons = new Set<string>();
  private epoch = 0;
  private tail: Promise<unknown> = Promise.resolve();
  private active = new Set<AbortController>();
  private windows = new Map<string, NativeWindow>();
  private grants = new Set<string>();

  constructor(
    private readonly options: {
      helperPath: string;
      platform?: string;
      /** Native, main-process consent; never supplied by a web page or model. */
      authorize(scope: {
        spaceId: string;
        userId: string;
        botId: string;
        application: string;
      }): Promise<boolean>;
      onControl?(active: boolean): void;
      invoke?: (request: Record<string, unknown>, signal: AbortSignal) => Promise<HelperResult>;
    },
  ) {}

  private scope(context: AdapterContext): string {
    if (!context.botId) throw new Error("A bot identity is required for Mac control.");
    return JSON.stringify([context.spaceId, context.userId, context.botId]);
  }

  private call(request: Record<string, unknown>, signal: AbortSignal): Promise<HelperResult> {
    if ((this.options.platform ?? process.platform) !== "darwin")
      throw new Error("Mac control requires macOS.");
    return this.options.invoke
      ? this.options.invoke(request, signal)
      : invokeMacHelper(this.options.helperPath, request, signal);
  }

  async state(context: AdapterContext): Promise<ComputerRuntimeState> {
    const state = await this.call({ command: "status" }, context.signal);
    const ready = !state.locked && state.screenCapture && state.accessibility;
    return {
      graphical: ready,
      pageBrowser: false,
      takeover: ready,
      screenCapture: state.screenCapture ? "granted" : "denied",
      accessibility: state.accessibility ? "granted" : "denied",
      reason: state.locked
        ? "This Mac is locked."
        : !state.screenCapture
          ? "Screen Recording permission is missing."
          : !state.accessibility
            ? "Accessibility permission is missing."
            : null,
      recovery: ready
        ? null
        : state.locked
          ? "Unlock this Mac."
          : "Allow Taskilo in System Settings → Privacy & Security, then retry.",
    };
  }

  private serial<T>(
    context: AdapterContext,
    operation: (signal: AbortSignal, scope: string, epoch: number) => Promise<T>,
  ): Promise<T> {
    const scope = this.scope(context);
    const epoch = this.epoch;
    const run = bestEffort("native desktop run", this.tail).then(async () => {
      context.signal.throwIfAborted();
      if (epoch !== this.epoch || this.humanToken) throw new Error("Mac control is paused.");
      if (this.owner && this.owner !== scope) throw new Error("Another bot holds this Mac.");
      this.owner = scope;
      const controller = new AbortController();
      this.active.add(controller);
      const signal = AbortSignal.any([context.signal, controller.signal]);
      this.options.onControl?.(true);
      try {
        return await operation(signal, scope, epoch);
      } catch (error) {
        await this.releaseButtons();
        throw error;
      } finally {
        this.active.delete(controller);
        this.options.onControl?.(false);
      }
    });
    this.tail = run;
    return run;
  }

  private async approve(
    application: string,
    context: AdapterContext,
    signal: AbortSignal,
    epoch: number,
  ) {
    const key = JSON.stringify([this.scope(context), application]);
    if (!this.grants.has(key)) {
      if (
        !(await withDesktopAbort(
          this.options.authorize({
            spaceId: context.spaceId,
            userId: context.userId,
            botId: context.botId!,
            application,
          }),
          signal,
        ))
      )
        throw new Error("Mac application access was declined.");
      signal.throwIfAborted();
      if (epoch !== this.epoch) throw new Error("Mac control was revoked.");
      this.grants.add(key);
    }
  }

  async observe(context: AdapterContext): Promise<ComputerObservation> {
    return this.serial(context, async (signal, scope, epoch) => {
      const status = await this.call({ command: "status" }, signal);
      if (!status.screenCapture || !status.accessibility)
        throw new Error(
          "Allow Taskilo in Privacy & Security → Screen Recording and Accessibility.",
        );
      if (!status.window || status.locked)
        throw new Error("Unlock this Mac and focus an application window.");
      if (context.screenApplication && status.window.application !== context.screenApplication)
        throw new Error(
          "The application changed. Focus the approved application before observing.",
        );
      await this.approve(status.window.application, context, signal, epoch);
      const result = await this.call({ command: "observe", window: status.window }, signal);
      if (!result.image || !result.window) throw new Error("Mac screen capture is unavailable.");
      if (context.screenApplication && result.window.application !== context.screenApplication)
        throw new Error(
          "The application changed. Focus the approved application before observing.",
        );
      this.windows.set(scope, result.window);
      return computerObservation(Buffer.from(result.image, "base64"), {
        mimeType: "image/png",
        width: result.window.width,
        height: result.window.height,
        activeWindow: { id: String(result.window.id) },
      });
    });
  }

  async act(
    request: ComputerActionRequest,
    context: AdapterContext,
  ): Promise<ComputerActionResult> {
    const actions = boundedComputerActions(request.actions);
    const completed = await this.serial(context, async (signal, scope, epoch) => {
      for (const action of actions) {
        signal.throwIfAborted();
        if (action.kind === "open")
          throw new Error(
            "Open paths through the approved application; arbitrary Mac paths are unavailable.",
          );
        if (action.kind === "launch" || action.kind === "focus") {
          if (context.screenApplication && action.application !== context.screenApplication)
            throw new Error("The application differs from the approved request.");
          await this.approve(action.application, context, signal, epoch);
          await this.call(
            {
              command: "focus",
              application: action.application,
              ...(action.uri ? { uri: action.uri } : {}),
            },
            signal,
          );
          this.windows.delete(scope);
          continue;
        }
        const window = this.windows.get(scope);
        if (!window) throw new Error("Observe the application before sending input.");
        if (context.screenApplication && window.application !== context.screenApplication)
          throw new Error(
            "The application changed. Observe the approved application before input.",
          );
        await this.approve(window.application, context, signal, epoch);
        if (action.kind === "pointer" && ["down", "click"].includes(action.type))
          this.buttons.add(action.button ?? "left");
        const nativeAction =
          action.kind === "pointer" && action.type === "move"
            ? { ...action, dragButton: [...this.buttons][0] }
            : action;
        await this.call({ command: "act", action: nativeAction, window }, signal);
        if (action.kind === "pointer" && ["up", "click"].includes(action.type))
          this.buttons.delete(action.button ?? "left");
      }
      return actions.length;
    });
    if (request.observe === false) return { completed };
    return { completed, observation: await this.observe(context) };
  }

  async setHumanControl(interactive: boolean, token: string | undefined, context: AdapterContext) {
    const scope = this.scope(context);
    if (!token || (this.owner && this.owner !== scope))
      throw new Error("Invalid Mac control lease.");
    if (interactive) {
      if (this.humanToken && this.humanToken !== token)
        throw new Error("Mac control lease changed.");
      this.owner = scope;
      this.humanToken = token;
      this.fence();
      await bestEffort("native desktop set human control", this.tail);
      await this.releaseButtons();
    } else {
      if (this.humanToken !== token) throw new Error("Mac control lease changed.");
      this.humanToken = null;
      this.fence();
      this.owner = null;
    }
  }

  private fence() {
    this.epoch++;
    this.windows.clear();
    for (const controller of this.active) controller.abort();
  }

  private async releaseButtons() {
    const buttons = [...this.buttons];
    if (!buttons.length) return;
    // Release only input owned by this driver, including after an aborted helper.
    await this.call({ command: "releaseInput", buttons }, AbortSignal.timeout(3_000));
    for (const button of buttons) this.buttons.delete(button);
  }

  /** Emergency stop revokes every app grant and invalidates queued work. */
  async stop() {
    this.fence();
    this.grants.clear();
    this.owner = null;
    this.humanToken = null;
    this.options.onControl?.(false);
    await bestEffort("native desktop stop", this.tail);
    await this.releaseButtons();
  }
  async release(context: AdapterContext) {
    if (this.owner !== this.scope(context) || this.humanToken) return;
    this.fence();
    await bestEffort("native desktop release", this.tail);
    await this.releaseButtons();
    this.owner = null;
  }
}

export function invokeMacHelper(
  helperPath: string,
  request: Record<string, unknown>,
  signal: AbortSignal,
): Promise<HelperResult> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(helperPath, [], { stdio: ["pipe", "pipe", "ignore"], shell: false });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    const finish = (error?: Error, value?: HelperResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      if (error) {
        child.kill("SIGKILL");
        reject(error);
      } else resolve(value!);
    };
    const abort = () => finish(new Error("Mac operation cancelled."));
    const timeout = setTimeout(
      () => finish(new Error("Mac operation timed out; observe before retrying.")),
      15_000,
    );
    child.on("error", () =>
      finish(new Error("The Taskilo Mac helper is unavailable. Reinstall the desktop app.")),
    );
    child.stdin.on("error", () => finish(new Error("The Mac helper disconnected.")));
    child.stdout.on("data", (data: Buffer) => {
      bytes += data.length;
      if (bytes > 20 * 1024 * 1024) return finish(new Error("Mac response exceeded its limit."));
      chunks.push(data);
    });
    child.on("close", (code) => {
      if (settled) return;
      try {
        if (code !== 0) throw new Error();
        const result = JSON.parse(Buffer.concat(chunks).toString("utf8")) as HelperResult;
        if (result.error) return finish(new Error(result.error));
        finish(undefined, result);
      } catch {
        finish(new Error("The Mac helper failed; observe before retrying."));
      }
    });
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) return abort();
    child.stdin.end(JSON.stringify({ id: randomUUID(), ...request }));
  });
}
