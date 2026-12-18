// @vitest-environment jsdom
import type { Bot, Group, Space } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";

import { act, createElement, useState } from "react";

import { createRoot } from "react-dom/client";

import { expect, it, vi } from "vitest";

import type { SnoozeChat } from "./use-chat-snooze";

import { useChatSnooze } from "./use-chat-snooze";

const mocks = vi.hoisted(() => ({ error: vi.fn(), client: {} as unknown, selection: "space" }));

const toast = vi.hoisted(() => ({ error: vi.fn() }));

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }),
}));

vi.mock("@rakazo/ui-web", () => ({ toast }));

vi.mock("../../../lib/query/rpc", () => ({
  createSpaceRpc: () => mocks.client,
  selectedSpaceId: () => mocks.selection,
}));

(
  globalThis as {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  }
).IS_REACT_ACT_ENVIRONMENT = true;

it("puts a chat back to what the server saved when a snooze and its quick undo both fail", async () => {
  const calls: Array<{
    reject: (error: Error) => void;
  }> = [];
  const rpc = {
    threads: {
      snooze: () => new Promise((_resolve, reject) => calls.push({ reject })),
    },
  };
  mocks.client = rpc;
  mocks.error.mockClear();
  const refreshBots = vi.fn(async () => undefined);
  let state:
    | {
        bots: Bot[];
        snooze: SnoozeChat;
      }
    | undefined;
  function Harness() {
    const [bots, setBots] = useState([{ id: "bot", spaceId: "space", snoozedUntil: null } as Bot]);
    const [, setGroups] = useState<Group[]>([]);
    const [, setSpaces] = useState<Space[]>([]);
    const snooze = useChatSnooze({
      owner: "session",
      onError: mocks.error,
      openSpaceId: "space",
      setBots,
      setGroups,
      setSpaces,
      refreshBots,
    });
    state = { bots, snooze };
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  const chat = { kind: "bot" as const, id: "bot", spaceId: "space" };
  const tomorrow = "2026-11-08T09:00:00.000Z";
  await act(async () => state!.snooze({ ...chat, snoozedUntil: null }, tomorrow));
  await act(async () => state!.snooze({ ...chat, snoozedUntil: tomorrow }, null));
  expect(state!.bots[0]!.snoozedUntil).toBeNull();
  // The snooze fails; the undo, sent after it, fails too.
  await act(async () => calls[0]!.reject(new Error("offline")));
  await act(async () => calls[1]!.reject(new Error("offline")));
  expect(state!.bots[0]!.snoozedUntil).toBeNull();
  expect(mocks.error).toHaveBeenCalledTimes(1);
  expect(refreshBots).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
});

it("drops queued choices and late UI callbacks when the session changes", async () => {
  let reject!: (reason: Error) => void;
  const send = vi.fn(() => {
    const rejectGate = deferred<never>();
    reject = rejectGate.reject;
    return rejectGate.promise;
  });
  mocks.client = { threads: { snooze: send } };
  mocks.error.mockClear();
  mocks.selection = "space";
  const refreshBots = vi.fn(async () => undefined);
  let snooze!: SnoozeChat;
  function Harness({ owner }: { owner: string }) {
    const [, setBots] = useState<Bot[]>([]);
    const [, setGroups] = useState<Group[]>([]);
    const [, setSpaces] = useState<Space[]>([]);
    snooze = useChatSnooze({
      owner,
      openSpaceId: "space",
      setBots,
      setGroups,
      setSpaces,
      refreshBots,
      onError: mocks.error,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness, { owner: "old" })));
  const chat = { kind: "bot" as const, id: "bot", spaceId: "space" };
  await act(async () => snooze(chat, "2026-11-16T09:00:00Z"));
  await act(async () => snooze(chat, null));
  await act(async () => root.render(createElement(Harness, { owner: "new" })));
  await act(async () => reject(new Error("offline")));
  expect(send).toHaveBeenCalledTimes(1);
  expect(mocks.error).not.toHaveBeenCalled();
  expect(refreshBots).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

it("does not send a choice after the persisted Space selection changes", async () => {
  const send = vi.fn(async () => undefined);
  mocks.client = { threads: { snooze: send } };
  mocks.selection = "space";
  let snooze!: SnoozeChat;
  function Harness() {
    const [, setBots] = useState<Bot[]>([]);
    const [, setGroups] = useState<Group[]>([]);
    const [, setSpaces] = useState<Space[]>([]);
    snooze = useChatSnooze({
      owner: "session",
      openSpaceId: "space",
      setBots,
      setGroups,
      setSpaces,
      refreshBots: async () => undefined,
      onError: mocks.error,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  await act(async () => {
    snooze({ kind: "bot", id: "b", spaceId: "space" }, null);
    mocks.selection = "other";
  });
  expect(send).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
