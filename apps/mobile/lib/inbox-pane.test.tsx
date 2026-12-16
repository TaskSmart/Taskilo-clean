// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import * as React from "react";
import { act, useCallback, useEffect, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import { afterEach, expect, it, vi } from "vitest";

const testFileUrl = import.meta.url;
const source = readFileSync(new URL("../app/index.tsx", testFileUrl), "utf8");
const compile = (text: string) =>
  ts.transpileModule(text, {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  }).outputText;
afterEach(() => vi.unstubAllGlobals());
it("uses one live inbox in split mode and resets its state when the account session changes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let generation = 1,
    inboxBeside = true,
    mounts = 0,
    unmounts = 0;
  const listeners = new Set<() => void>();
  const props: unknown[] = [];
  const scope = {
    React,
    useSyncExternalStore,
    subscribeSessionGeneration: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    currentSessionGeneration: () => generation,
    currentReadySessionGeneration: () => generation,
    useSplitView: () => ({ split: inboxBeside }),
    PickChatPane: () => <span>Select a bot</span>,
    subscribeOrganizationSwitch: () => () => {},
    organizationSwitchEpoch: () => 0,
    useI18n: () => ({ t: (text: string) => text }),
    mobileTokens: () => ({ mutedForeground: "gray" }),
    View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
    Home: (input: unknown) => {
      props.push(input);
      useEffect(() => {
        mounts++;
        return () => {
          unmounts++;
        };
      }, []);
      return <span>Live inbox</span>;
    },
  };
  const fragment = source
    .slice(source.indexOf("export default function HomeRoute()"), source.indexOf("function Home({"))
    .replaceAll("export default ", "")
    .replaceAll("export ", "");
  const { HomeRoute, InboxPane } = new Function(
    ...Object.keys(scope),
    compile(`${fragment}\nreturn { HomeRoute, InboxPane };`),
  )(...Object.values(scope));
  const host = document.createElement("div"),
    root = createRoot(host);
  await act(async () => root.render(<HomeRoute />));
  expect(host.textContent).toBe("Select a bot");
  expect(mounts).toBe(0);
  const onSelectSpace = vi.fn();
  await act(async () => root.render(<InboxPane onSelectSpace={onSelectSpace} />));
  expect(host.textContent).toBe("Live inbox");
  expect(props.at(-1)).toMatchObject({ embedded: true, onSelectSpace });
  await act(async () => {
    generation++;
    for (const listener of listeners) listener();
  });
  expect({ mounts, unmounts }).toEqual({ mounts: 2, unmounts: 1 });
  inboxBeside = false;
  await act(async () => root.render(<HomeRoute />));
  expect(props.at(-1)).toMatchObject({ embedded: false });
  await act(async () => root.unmount());
  expect(listeners.size).toBe(0);
});
it.each([
  [false, "/thread", "push"],
  [true, "/thread", "replace"],
  [true, "/group-thread", "replace"],
  [true, "/", "push"],
])("opens a chat correctly (embedded=%s, route=%s)", async (embedded, pathname, method) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const router = { push: vi.fn(), replace: vi.fn(), canDismiss: () => false };
  const fragment = source.slice(
    source.indexOf("  const openChat = useCallback("),
    source.indexOf("  useEffect(", source.indexOf("  const openChat = useCallback(")),
  );
  const Probe = new Function(
    "React",
    "useCallback",
    "embedded",
    "pathname",
    "router",
    compile(
      `function Probe() { ${fragment} return <button onClick={() => openChat({ pathname: "/thread", params: { botId: "other" } })}>Open</button>; }\nreturn Probe;`,
    ),
  )(React, useCallback, embedded, pathname, router);
  const host = document.createElement("div"),
    root = createRoot(host);
  await act(async () => root.render(<Probe />));
  await act(async () => host.querySelector("button")!.click());
  expect(router[method as "push" | "replace"]).toHaveBeenCalledExactlyOnceWith({
    pathname: "/thread",
    params: { botId: "other" },
  });
  expect(router[method === "push" ? "replace" : "push"]).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
