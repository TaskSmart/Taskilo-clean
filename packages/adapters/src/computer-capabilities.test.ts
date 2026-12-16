import type { SandboxProvider } from "@rakazo/adapter-kit";
import { describe, expect, it } from "vitest";
import { computerCapabilitySnapshot } from "./computer-capabilities.js";
import { FakeSandboxProvider } from "./providers/computer/fake/fake-sandbox.js";

const context = {
  spaceId: "s",
  userId: "u",
  botId: "b",
  operationId: "t",
  traceId: "t",
  signal: new AbortController().signal,
};
const computer = { id: "c", botId: "b", kind: "docker" as const, providerRef: "c" };
describe("runtime capabilities", () => {
  it("keeps page tools independent of graphics and model vision", async () => {
    const sandbox = new FakeSandboxProvider() as SandboxProvider;
    sandbox.runtimeState = async () => ({
      graphical: false,
      pageBrowser: true,
      takeover: false,
      screenCapture: "not_required",
      accessibility: "not_required",
      reason: null,
      recovery: null,
    });
    expect(
      await computerCapabilitySnapshot({
        sandbox,
        computer,
        context,
        modelImages: false,
        heldForTakeover: false,
      }),
    ).toMatchObject({ graphical: false, pageBrowser: true, modelImages: false });
  });
  it("fails closed when the selected runtime is disconnected", async () => {
    const sandbox = new FakeSandboxProvider() as SandboxProvider;
    sandbox.runtimeState = async () => {
      throw new Error("disconnected");
    };
    expect(
      await computerCapabilitySnapshot({
        sandbox,
        computer: { ...computer, kind: "desktop" },
        context,
        heldForTakeover: true,
      }),
    ).toMatchObject({
      target: "this-mac",
      provider: "desktop",
      graphical: false,
      pageBrowser: false,
      takeover: false,
      heldForTakeover: true,
      modelImages: null,
    });
  });
});
