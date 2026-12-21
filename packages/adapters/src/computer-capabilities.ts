import type {
  AdapterContext,
  BrowserProvider,
  ComputerRef,
  SandboxProvider,
} from "@rakazo/adapter-kit";
import type { ComputerCapabilitySnapshot } from "@rakazo/contracts";

/** The same capability decision is used for diagnostics and tool admission. Fail closed. */
export async function computerCapabilitySnapshot(input: {
  sandbox: SandboxProvider;
  browser?: BrowserProvider;
  computer: ComputerRef;
  context: AdapterContext;
  modelImages?: boolean;
  heldForTakeover: boolean;
}): Promise<ComputerCapabilitySnapshot> {
  const descriptor = input.sandbox.describe();
  const native = input.computer.kind === "desktop";
  const base = {
    graphical: descriptor.capabilities.graphical,
    pageBrowser: Boolean(input.browser?.describe().capabilities.page ?? input.sandbox.pageBrowser),
    takeover: descriptor.capabilities.takeover,
    screenCapture: "not_required" as const,
    accessibility: "not_required" as const,
    reason: descriptor.capabilities.graphical
      ? null
      : "Graphical control is unavailable on this computer.",
    recovery: descriptor.capabilities.graphical
      ? null
      : "Select a computer with graphical control.",
  };
  const state = input.sandbox.runtimeState
    ? await input.sandbox.runtimeState(input.computer, input.context).catch(() => ({
        ...base,
        graphical: false,
        pageBrowser: false,
        takeover: false,
        screenCapture: "unknown" as const,
        accessibility: "unknown" as const,
        reason: "The computer runtime is unavailable.",
        recovery: "Reconnect the computer and try again.",
      }))
    : base;
  return {
    ...state,
    target: descriptor.id === "none" ? "none" : native ? "this-mac" : "hosted",
    provider: native ? "desktop" : descriptor.id,
    modelImages: input.modelImages ?? null,
    heldForTakeover: input.heldForTakeover,
  };
}
