import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom

import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import type { MobileBot, MobileGroup } from "./api/api";
import type { MobileSpace } from "./api/mobile-types";
import { useChatSnooze } from "./use-chat-snooze";

const mocks = vi.hoisted(() => ({
  selection: "selected",
  session: 1,
  endpoint: 1,
  rpc: vi.fn(),
  alert: vi.fn(),
}));
vi.mock("react-native", () => ({ Alert: { alert: mocks.alert } }));
vi.mock("./i18n/i18n", () => ({ t: (value: string) => value }));
vi.mock("./api/user-error", () => ({ errorText: () => "offline" }));
vi.mock("./api/session", () => ({ currentSessionGeneration: () => mocks.session }));
vi.mock("./api/api", () => ({
  currentApiBase: () => "http://127.0.0.1:3130",
  currentApiEndpointGeneration: () => mocks.endpoint,
  selectedSpaceId: () => mocks.selection,
  captureApiRequestContext: async () => ({
    apiBase: "http://127.0.0.1:3130",
    sessionGeneration: mocks.session,
    endpointGeneration: mocks.endpoint,
    headers: { authorization: "Bearer synthetic", "x-rakazo-space-id": mocks.selection },
  }),
  rpc: mocks.rpc,
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  mocks.selection = "selected";
  mocks.session = 1;
  mocks.endpoint = 1;
  mocks.rpc.mockReset();
  mocks.alert.mockReset();
});

async function harness() {
  const refresh = vi.fn(async () => undefined);
  let snooze!: ReturnType<typeof useChatSnooze>;
  let bots: MobileBot[] = [];
  function Harness() {
    const [value, setBots] = useState([
      { id: "bot", spaceId: "other", snoozedUntil: null } as MobileBot,
    ]);
    bots = value;
    const [, setGroups] = useState<MobileGroup[]>([]);
    const [, setSpaces] = useState<MobileSpace[]>([]);
    snooze = useChatSnooze({
      owner: "viewer",
      openSpaceId: "other",
      setBots,
      setGroups,
      setSpaces,
      refresh,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  return {
    root,
    refresh,
    getBots: () => bots,
    snooze: (until: string | null) => snooze("bot", bots[0]!, until),
  };
}

it("pins saves to the target Space and rolls back to the last successful choice", async () => {
  mocks.rpc.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new Error("offline"));
  const state = await harness();
  const until = "2026-11-16T09:00:00Z";
  await act(async () => state.snooze(until));
  expect(mocks.rpc).toHaveBeenCalledWith(
    "threads/snooze",
    { botId: "bot", until },
    {
      requestContext: expect.objectContaining({
        headers: { authorization: "Bearer synthetic", "x-rakazo-space-id": "other" },
      }),
    },
  );
  await act(async () => state.snooze(null));
  expect(state.getBots()[0]!.snoozedUntil).toBe(until);
  expect(mocks.alert).toHaveBeenCalledTimes(1);
  await act(async () => state.root.unmount());
});

it.each(["session", "endpoint", "selection", "unmount"] as const)(
  "drops queued saves and late callbacks after %s changes",
  async (boundary) => {
    let reject!: (error: Error) => void;
    mocks.rpc.mockImplementation(() => {
      const rejectGate = deferred<never>();
      reject = rejectGate.reject;
      return rejectGate.promise;
    });
    const state = await harness();
    await act(async () => state.snooze("2026-11-16T09:00:00Z"));
    await act(async () => state.snooze(null));
    if (boundary === "session") mocks.session++;
    else if (boundary === "endpoint") mocks.endpoint++;
    else if (boundary === "selection") mocks.selection = "new";
    else await act(async () => state.root.unmount());
    await act(async () => reject(new Error("offline")));
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.alert).not.toHaveBeenCalled();
    expect(state.refresh).not.toHaveBeenCalled();
    if (boundary !== "unmount") await act(async () => state.root.unmount());
  },
);
