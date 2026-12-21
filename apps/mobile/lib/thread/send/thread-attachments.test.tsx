// @vitest-environment jsdom
import { ATTACHMENT_MAX_COUNT } from "@rakazo/contracts";
// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { act, Suspense, startTransition, use, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DropLimits, DropPayload } from "../../composer/file-drop";
import { useIncomingShareImport } from "./thread-attachments";

const incomingShareSnapshot = vi.hoisted(() => ({
  text: "",
  files: [],
  arrivedAt: 0,
  generation: 1,
}));

const mock = vi.hoisted(() => ({
  owner: "owner-a",
  listeners: new Set<() => void>(),
  pick: vi.fn(),
  dropped: vi.fn(),
  shared: vi.fn(),
  takeShare: vi.fn(),
  retryShare: vi.fn(),
  releaseShare: vi.fn(),
  shareCurrent: vi.fn(),
  release: vi.fn().mockResolvedValue(undefined),
  capture: vi.fn(),
  rpc: vi.fn(),
  drop: undefined as undefined | ((payload: DropPayload) => void),
  limits: undefined as undefined | DropLimits,
}));

vi.mock("../../api-request-owner", () => ({
  mobileRequestOwner: () => mock.owner,
  subscribeMobileRequestOwner: (fn: () => void) => {
    mock.listeners.add(fn);
    return () => mock.listeners.delete(fn);
  },
}));

vi.mock("../../api/api", () => ({ captureApiRequestContext: mock.capture, rpc: mock.rpc }));

vi.mock("../../composer/file-drop", () => ({ releaseDroppedFile: mock.release }));

vi.mock("../../i18n/i18n", () => {
  const t = (s: string, values?: Record<string, string>) =>
    s.replace(/\{(\w+)\}/g, (_, key: string) => values?.[key] ?? key);
  return { t, useI18n: () => ({ t }) };
});

import {
  releaseIncomingShareFiles,
  retryIncomingShare,
  takeIncomingShare,
} from "../../composer/incoming-share";

import type { PickedAttachment } from "../../composer/pick-attachments";

import { pickDocuments, readDroppedFiles, readSharedFiles } from "../../composer/pick-attachments";

import { useThreadAttachments } from "./thread-attachments";

let root: ReturnType<typeof createRoot>, host: HTMLDivElement;

let state: ReturnType<typeof useThreadAttachments>, key: string | undefined, readOnly: boolean;

const localPicked = (name = "notes.txt") => ({
  id: name,
  name,
  mimeType: "text/plain" as const,
  contentBase64: "dGVzdA==",
});

const result = (count = 1) => ({
  attachments: Array.from({ length: count }, (_, i) => localPicked(`file-${i}.txt`)),
  skipped: [],
});

function Harness() {
  state = useThreadAttachments(key, readOnly);
  return (
    <div>
      {state.pendingAttachments.map((f) => f.name).join(",")}
      {state.attachmentNotice}
    </div>
  );
}

async function render() {
  await act(async () => root.render(<Harness />));
}

const sessionCaches = vi.hoisted(() => [] as Array<() => void>);

const fileDrop = vi.hoisted(() => ({
  onDrop: undefined as undefined | ((drop: DropPayload) => void),
}));

vi.mock("../../api/session", () => ({
  registerSessionDiskCache: (clear: () => void) => sessionCaches.push(clear),
}));

vi.mock("../../composer/pick-attachments", () => ({
  pickDocuments: mock.pick,
  pickFromLibrary: mock.pick,
  readDroppedFiles: mock.dropped,
  readSharedFiles: mock.shared,
  takePhoto: mock.pick,
}));

vi.mock("../../composer/use-file-drop", () => ({
  useFileDrop: (_key: unknown, onDrop: NonNullable<typeof fileDrop.onDrop>, limits: DropLimits) => {
    fileDrop.onDrop = onDrop;
    mock.drop = onDrop as typeof mock.drop;
    mock.limits = limits;
  },
}));

vi.mock("../../composer/incoming-share", () => ({
  isIncomingShareCurrent: mock.shareCurrent,
  releaseIncomingShareFiles: mock.releaseShare,
  retryIncomingShare: mock.retryShare,
  takeIncomingShare: mock.takeShare,
  getIncomingShare: () => incomingShareSnapshot,
  subscribeIncomingShare: () => () => undefined,
}));

vi.mock("../../api/user-error", () => ({ errorText: (_: unknown, fallback: string) => fallback }));

vi.mock("../../platform/monitoring", () => ({ reportMobileError: vi.fn() }));

let attachments: ReturnType<typeof useThreadAttachments>;

/** The import probe's state as last committed; a render React discards does not change it. */
let committedAttachments: ReturnType<typeof useThreadAttachments>;

/** A chat reopened after leaving it: a fresh screen instance on a fresh root. */
function mount(node: React.ReactNode) {
  root = createRoot(document.createElement("div"));
  act(() => root.render(node));
}

function unmount() {
  act(() => root.unmount());
}

function Probe({
  botId,
  draftScope,
  uploadConfig,
}: {
  botId: string;
  draftScope?: {
    apiBase: string;
    userId: string;
    threadKey: string;
  };
  uploadConfig?: {
    maxUploadSizeBytes?: number;
    maxAttachmentsPerMessage?: number;
  };
}) {
  attachments = useThreadAttachments({ botId, readOnly: false, uploadConfig, draftScope });
  return null;
}

const defaultUploadConfig = {};

const twoAttachments = { maxAttachmentsPerMessage: 2 };

function ImportProbe({
  botId,
  focused = true,
  uploadConfig = defaultUploadConfig,
}: {
  botId: string;
  focused?: boolean;
  uploadConfig?: {
    maxAttachmentsPerMessage?: number;
  };
}) {
  attachments = useThreadAttachments({
    botId,
    readOnly: false,
    uploadConfig,
    draftScope: { apiBase: "https://example.test", userId: "user-1", threadKey: botId },
  });
  useIncomingShareImport({
    attachments,
    composerRef: { current: null },
    focused,
    readOnly: false,
    threadKey: botId,
    uploadConfig,
  });
  const current = attachments;
  useLayoutEffect(() => {
    committedAttachments = current;
  });
  return null;
}

function attachment(
  id: string,
  threadKey: string,
): PickedAttachment & {
  threadKey: string;
} {
  return { id, name: `${id}.txt`, mimeType: "text/plain", contentBase64: "aGk=", threadKey };
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.owner = "owner-a";
  key = "chat-a";
  readOnly = false;
  mock.pick.mockResolvedValue(result());
  mock.dropped.mockResolvedValue(result());
  mock.takeShare.mockReturnValue(null);
  mock.shareCurrent.mockReturnValue(true);
  mock.shared.mockResolvedValue({ ...result(), failedFiles: [], sources: [] });
  mock.capture.mockResolvedValue({
    apiBase: "https://api.example.test",
    headers: {},
    sessionGeneration: 1,
  });
  mock.rpc.mockResolvedValue({ maxUploadSizeBytes: 2 * 1024 * 1024 });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("uses the captured server upload limit for pickers and native copies", async () => {
  await render();
  await act(async () => state.attachFrom("file"));
  expect(mock.pick).toHaveBeenCalledWith(0, 2 * 1024 * 1024, ATTACHMENT_MAX_COUNT);
  expect(state.activePendingAttachments).toHaveLength(1);
  expect(mock.limits).toEqual({
    enabled: true,
    maxBytes: 2 * 1024 * 1024,
    maxFiles: ATTACHMENT_MAX_COUNT,
  });
  expect(mock.rpc).toHaveBeenCalledWith("me", undefined, {
    requestContext: expect.any(Object),
    skipSpaceAuthRecovery: true,
  });
});

it("limits two concurrent reads when they settle before another render", async () => {
  const first = deferred<ReturnType<typeof result>>(),
    second = deferred<ReturnType<typeof result>>();
  mock.pick.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  await render();
  await act(async () => {
    state.attachFrom("file");
    state.attachFrom("library");
  });
  await act(async () => {
    first.resolve(result(ATTACHMENT_MAX_COUNT - 1));
    second.resolve(result(3));
  });
  expect(state.activePendingAttachments).toHaveLength(ATTACHMENT_MAX_COUNT);
  expect(new Set(state.activePendingAttachments.map((f) => f.id)).size).toBe(ATTACHMENT_MAX_COUNT);
  expect(state.attachmentNotice).toContain(`max ${ATTACHMENT_MAX_COUNT} attachments`);
});

it("drops a picker result after leaving and returning to the same chat", async () => {
  const pending = deferred<ReturnType<typeof result>>();
  mock.pick.mockReturnValueOnce(pending.promise);
  await render();
  await act(async () => state.attachFrom("file"));
  key = "chat-b";
  await render();
  key = "chat-a";
  await render();
  await act(async () => pending.resolve(result()));
  expect(state.pendingAttachments).toHaveLength(0);
});

it.each(["server", "login", "Space"])(
  "drops a result and hides prior pending files after the %s changes",
  async () => {
    await render();
    await act(async () => state.attachFrom("file"));
    const pending = deferred<ReturnType<typeof result>>();
    mock.pick.mockReturnValueOnce(pending.promise);
    await act(async () => state.attachFrom("file"));
    mock.owner = "owner-b";
    await render();
    expect(state.pendingAttachments).toHaveLength(0);
    await act(async () => pending.resolve(result()));
    expect(state.pendingAttachments).toHaveLength(0);
  },
);

it("rejects stale callbacks even before the request owner subscription rerenders", async () => {
  await render();
  const old = state;
  mock.owner = "owner-b";
  await act(async () => {
    old.attachFrom("file");
    old.setPendingAttachments([{ ...localPicked(), threadKey: "chat-a" }]);
  });
  expect(mock.pick).not.toHaveBeenCalled();
  expect(state.pendingAttachments).toHaveLength(0);
  mock.drop?.({
    files: [{ uri: "file:///cache/dropped/old", name: "old.txt", mimeType: "text/plain", size: 4 }],
  });
  expect(mock.release).toHaveBeenCalledWith("file:///cache/dropped/old");
  expect(mock.dropped).not.toHaveBeenCalled();
});

it("contains picker failures as an attachment notice", async () => {
  mock.pick.mockRejectedValue(new Error("not readable"));
  await render();
  await act(async () => state.attachFrom("camera"));
  expect(state.attachmentNotice).toContain("permission denied");
  expect(state.pendingAttachments).toHaveLength(0);
});

it("disables read-only or targetless chats", async () => {
  readOnly = true;
  await render();
  await act(async () => state.attachFrom("file"));
  expect(mock.pick).not.toHaveBeenCalled();
  expect(mock.limits?.enabled).toBe(false);
  key = undefined;
  readOnly = false;
  await render();
  await act(async () => state.attachFrom("file"));
  expect(mock.pick).not.toHaveBeenCalled();
  expect(mock.limits?.enabled).toBe(false);
});

it("does not append a copy or picker result after unmount", async () => {
  const pending = deferred<ReturnType<typeof result>>();
  mock.pick.mockReturnValueOnce(pending.promise);
  await render();
  await act(async () => state.attachFrom("file"));
  await act(async () => root.unmount());
  await act(async () => pending.resolve(result()));
  expect(host.textContent).toBe("");
});

it("sends a dropped batch through the same picker preparation and count", async () => {
  await render();
  await act(async () => state.attachFrom("file"));
  const payload = {
    files: [{ uri: "file:///cache/dropped/one", name: "one.txt", mimeType: "text/plain", size: 4 }],
    skipped: ["extra.txt"],
  };
  await act(async () => mock.drop?.(payload));
  expect(mock.dropped).toHaveBeenCalledWith(
    payload.files,
    1,
    2 * 1024 * 1024,
    ["extra.txt"],
    ATTACHMENT_MAX_COUNT,
  );
  expect(state.activePendingAttachments).toHaveLength(2);
});

it("imports only an explicitly selected share and keeps text in the draft", async () => {
  await render();
  const share = { text: "Shared text", files: [], generation: 3, arrivedAt: Date.now() };
  mock.takeShare.mockReturnValueOnce(share);
  const text = vi.fn();
  await act(async () => state.importIncomingShare(3, text));
  expect(mock.takeShare).toHaveBeenCalledWith({
    generation: 3,
    target: "chat-a",
    owner: "owner-a",
  });
  expect(mock.shared).toHaveBeenCalledWith([], 0, 2 * 1024 * 1024, ATTACHMENT_MAX_COUNT);
  expect(text).toHaveBeenCalledWith("Shared text");
  expect(state.activePendingAttachments).toHaveLength(1);
  expect(state.shareImporting).toBe(false);
  expect(mock.releaseShare).toHaveBeenCalledWith([]);
});

it("drops delayed share results when the account or chat changes", async () => {
  await render();
  const read = deferred<{
    attachments: ReturnType<typeof picked>[];
    skipped: [];
    failedFiles: [];
    sources: [];
  }>();
  mock.shared.mockReturnValueOnce(read.promise);
  mock.takeShare.mockReturnValueOnce({ text: "Private text", files: [], generation: 3 });
  const text = vi.fn();
  let job: Promise<void>;
  await act(async () => {
    job = state.importIncomingShare(3, text);
    await flush();
  });
  expect(state.shareImporting).toBe(true);
  mock.owner = "owner-b";
  key = "chat-b";
  await render();
  await act(async () => {
    read.resolve({ ...result(), skipped: [], failedFiles: [], sources: [] });
    await job;
  });
  expect(text).not.toHaveBeenCalled();
  expect(state.activePendingAttachments).toEqual([]);
  expect(mock.retryShare).not.toHaveBeenCalled();
});

it("retries only failed files and does not duplicate imported text", async () => {
  await render();
  const file = { uri: "content://file/1", name: "notes.txt", mimeType: "text/plain" };
  const share = { text: "Note", files: [file], generation: 3 };
  mock.takeShare.mockReturnValueOnce(share);
  mock.shared.mockResolvedValueOnce({
    ...result(),
    skipped: [{ name: "notes.txt", reason: "could not read" }],
    failedFiles: [file],
    sources: [],
  });
  const text = vi.fn();
  await act(async () => state.importIncomingShare(3, text));
  expect(mock.retryShare).toHaveBeenCalledWith({ ...share, text: "", files: [file] });
  expect(text).toHaveBeenCalledOnce();
  expect(state.attachmentNotice).toContain("could not read");
});

it("refuses shares while read-only or before an upload policy is available", async () => {
  readOnly = true;
  await render();
  await act(async () => state.importIncomingShare(3, vi.fn()));
  expect(mock.takeShare).not.toHaveBeenCalled();
});

it("counts a read that settles before the next render against the attachment limit", async () => {
  function picked(id: string): PickedAttachment {
    return { id, name: `${id}.txt`, mimeType: "text/plain", contentBase64: "aGk=" };
  }
  function pending(id: string) {
    return { ...picked(id), threadKey: "bot-a" };
  }
  act(() => root.render(<Probe botId="bot-a" />));
  act(() => attachments.setPendingAttachments([pending("a1"), pending("a2"), pending("a3")]));
  type PickResult = {
    attachments: PickedAttachment[];
    skipped: Array<{
      name: string;
      reason: string;
    }>;
  };
  const settleFirst = deferred<PickResult>();
  const settleSecond = deferred<PickResult>();
  vi.mocked(pickDocuments).mockReturnValueOnce(settleFirst.promise);
  vi.mocked(pickDocuments).mockReturnValueOnce(settleSecond.promise);
  act(() => attachments.attachFrom("file"));
  act(() => attachments.attachFrom("file"));
  // Both reads settle in the same task, before React commits the first one's attachments.
  await act(async () => {
    settleFirst.resolve({ attachments: [picked("d1")], skipped: [] });
    settleSecond.resolve({ attachments: [picked("d2")], skipped: [] });
  });
  expect(attachments.activePendingAttachments.map((item) => item.id).sort()).toEqual([
    "a1",
    "a2",
    "a3",
    "d1",
  ]);
  // Before the fix there was no notice at all.
  expect(attachments.attachmentNotice).toBe("Skipped d2.txt (max 4 attachments)");
});

it("keeps a chat's unsent attachments when the chat is left and reopened", () => {
  const scope = { apiBase: "https://example.test", userId: "user-1", threadKey: "bot-a" };
  mount(<Probe botId="bot-a" draftScope={scope} />);
  act(() => attachments.setPendingAttachments([attachment("a1", "bot-a")]));
  unmount();
  mount(<Probe botId="bot-a" draftScope={scope} />);
  expect(attachments.activePendingAttachments.map((item) => item.id)).toEqual(["a1"]);
  // Another chat, or another account in the same chat, starts without them.
  unmount();
  mount(<Probe botId="bot-b" draftScope={{ ...scope, threadKey: "bot-b" }} />);
  expect(attachments.activePendingAttachments).toEqual([]);
  unmount();
  mount(<Probe botId="bot-a" draftScope={{ ...scope, userId: "user-2" }} />);
  expect(attachments.activePendingAttachments).toEqual([]);
});

it("keeps the iOS share copy until its attachment is sent or removed", async () => {
  const files = [{ uri: "file:///group/a1.txt", name: "a1.txt", mimeType: "text/plain" }];
  vi.mocked(takeIncomingShare).mockReturnValueOnce({
    text: "",
    files,
    arrivedAt: Date.now(),
    generation: 1,
  });
  vi.mocked(readSharedFiles).mockResolvedValueOnce({
    attachments: [attachment("s1", "bot-c")],
    skipped: [],
    failedFiles: [],
    sources: [files[0]!.uri],
  });
  mount(<ImportProbe botId="bot-c" />);
  await act(async () => {});
  expect(attachments.activePendingAttachments.map((item) => item.id)).toEqual(["s1"]);
  expect(releaseIncomingShareFiles).toHaveBeenCalledWith([]);
  act(() =>
    attachments.setPendingAttachments((current) => current.filter((item) => item.id !== "s1")),
  );
  expect(releaseIncomingShareFiles).toHaveBeenCalledWith([
    { uri: "file:///group/a1.txt", name: "", mimeType: null },
  ]);
});

it("restores the destination chat's draft on a warm link to another chat", () => {
  const scope = (threadKey: string) => ({
    apiBase: "https://example.test",
    userId: "user-7",
    threadKey,
  });
  mount(<Probe botId="bot-b" draftScope={scope("bot-b")} />);
  act(() => attachments.setPendingAttachments([attachment("b1", "bot-b")]));
  unmount();
  mount(<Probe botId="bot-a" draftScope={scope("bot-a")} />);
  act(() => attachments.setPendingAttachments([attachment("a1", "bot-a")]));
  // A warm deep link reuses the mounted screen with the other chat's parameters.
  act(() => root.render(<Probe botId="bot-b" draftScope={scope("bot-b")} />));
  expect(attachments.activePendingAttachments.map((item) => item.id)).toEqual(["b1"]);
});

it("bounds retained drafts for inactive chats, dropping the oldest", () => {
  const uploadConfig = { maxUploadSizeBytes: 3, maxAttachmentsPerMessage: 1 };
  const scope = (threadKey: string) => ({
    apiBase: "https://example.test",
    userId: "user-9",
    threadKey,
  });
  // "aGk=" carries 3 bytes, so two chats fill the 6-byte budget and the third drops the first.
  for (const bot of ["bot-x", "bot-y", "bot-z"]) {
    mount(<Probe botId={bot} draftScope={scope(bot)} uploadConfig={uploadConfig} />);
    act(() => attachments.setPendingAttachments([attachment(`${bot}-f`, bot)]));
    unmount();
  }
  mount(<Probe botId="bot-x" draftScope={scope("bot-x")} uploadConfig={uploadConfig} />);
  expect(attachments.activePendingAttachments).toEqual([]);
  unmount();
  mount(<Probe botId="bot-z" draftScope={scope("bot-z")} uploadConfig={uploadConfig} />);
  expect(attachments.activePendingAttachments.map((item) => item.id)).toEqual(["bot-z-f"]);
});

it("clears retained drafts and share copies on a session change", async () => {
  const files = [{ uri: "file:///group/s1.txt", name: "s1.txt", mimeType: "text/plain" }];
  vi.mocked(takeIncomingShare).mockReturnValueOnce({
    text: "",
    files,
    arrivedAt: Date.now(),
    generation: 1,
  });
  vi.mocked(readSharedFiles).mockResolvedValueOnce({
    attachments: [attachment("s1", "bot-d")],
    skipped: [],
    failedFiles: [],
    sources: [files[0]!.uri],
  });
  mount(<ImportProbe botId="bot-d" />);
  await act(async () => {});
  unmount();
  vi.mocked(releaseIncomingShareFiles).mockClear();
  expect(sessionCaches).toHaveLength(1);
  act(() => sessionCaches[0]!());
  mount(<ImportProbe botId="bot-d" />);
  await act(async () => {});
  expect(attachments.activePendingAttachments).toEqual([]);
  expect(releaseIncomingShareFiles).toHaveBeenCalledWith([
    { uri: "file:///group/s1.txt", name: "", mimeType: null },
  ]);
});

type Read = {
  attachments: PickedAttachment[];
  skipped: Array<{
    name: string;
    reason: string;
  }>;
};

function picked(id: string): PickedAttachment {
  return { id, name: `${id}.txt`, mimeType: "text/plain", contentBase64: "aGk=" };
}

/** A share of two files whose read waits until the returned function settles it. */
function slowShare() {
  const files = ["s1", "s2"].map((id) => ({
    uri: `file:///group/${id}.txt`,
    name: `${id}.txt`,
    mimeType: "text/plain",
  }));
  vi.mocked(takeIncomingShare).mockReturnValueOnce({
    text: "",
    files,
    arrivedAt: Date.now(),
    generation: 1,
  });
  let settle!: () => void;
  vi.mocked(readSharedFiles).mockReturnValueOnce(
    new Promise((resolve) => {
      settle = () =>
        resolve({
          attachments: [picked("s1"), picked("s2")],
          skipped: [],
          failedFiles: [],
          sources: files.map((file) => file.uri),
        });
    }),
  );
  return { files, settle: () => settle() };
}

it("checks for a share when the already mounted chat regains focus", () => {
  mount(<ImportProbe botId="bot-share-focus" focused={false} />);
  expect(takeIncomingShare).not.toHaveBeenCalled();
  act(() => root.render(<ImportProbe botId="bot-share-focus" />));
  expect(takeIncomingShare).toHaveBeenCalledExactlyOnceWith({
    target: "bot-share-focus",
    owner: "owner-a",
    generation: 1,
  });
});

it("holds a share import to the attachment limit when a picker opened before it settles first", async () => {
  const settlePicker = deferred<Read>();
  vi.mocked(pickDocuments).mockReturnValueOnce(settlePicker.promise);
  // The picker opens before the share is taken; the new limits then start the import.
  mount(<ImportProbe botId="bot-share-picker" />);
  act(() => attachments.attachFrom("file"));
  const share = slowShare();
  act(() => root.render(<ImportProbe botId="bot-share-picker" uploadConfig={twoAttachments} />));
  await act(async () =>
    settlePicker.resolve({ attachments: [picked("d1"), picked("d2")], skipped: [] }),
  );
  await act(async () => share.settle());
  expect(attachments.activePendingAttachments.map((item) => item.id)).toEqual(["d1", "d2"]);
  expect(attachments.attachmentNotice).toBe(
    "Skipped s1.txt (max 2 attachments), s2.txt (max 2 attachments)",
  );
  // Files left out by the limit give their share copies back.
  expect(releaseIncomingShareFiles).toHaveBeenLastCalledWith(share.files);
});

it("holds a share import to the attachment limit when files are dropped during it", async () => {
  const share = slowShare();
  mount(<ImportProbe botId="bot-share-drop" uploadConfig={twoAttachments} />);
  vi.mocked(readDroppedFiles).mockResolvedValueOnce({
    attachments: [picked("d1"), picked("d2")],
    skipped: [],
  });
  await act(async () => fileDrop.onDrop?.({ files: [], skipped: [] }));
  await act(async () => share.settle());
  expect(attachments.activePendingAttachments.map((item) => item.id)).toEqual(["d1", "d2"]);
  expect(attachments.attachmentNotice).toBe(
    "Skipped s1.txt (max 2 attachments), s2.txt (max 2 attachments)",
  );
});

it("keeps the share copy an earlier unsent attachment still uses when a later share overflows", async () => {
  const files = [{ uri: "file:///group/same.txt", name: "same.txt", mimeType: "text/plain" }];
  vi.mocked(takeIncomingShare).mockReturnValueOnce({
    text: "",
    files,
    arrivedAt: Date.now(),
    generation: 1,
  });
  vi.mocked(readSharedFiles).mockResolvedValueOnce({
    attachments: [picked("e1")],
    skipped: [],
    failedFiles: [],
    sources: [files[0]!.uri],
  });
  mount(<ImportProbe botId="bot-share-reuse" uploadConfig={twoAttachments} />);
  await act(async () => {});
  expect(attachments.activePendingAttachments.map((item) => item.id)).toEqual(["e1"]);
  unmount();
  // A later share reuses the file name, so its copy has the same URI as e1's.
  vi.mocked(takeIncomingShare).mockReturnValueOnce({
    text: "",
    files,
    arrivedAt: Date.now(),
    generation: 2,
  });
  let settle!: () => void;
  vi.mocked(readSharedFiles).mockReturnValueOnce(
    new Promise((resolve) => {
      settle = () =>
        resolve({
          attachments: [picked("s1")],
          skipped: [],
          failedFiles: [],
          sources: [files[0]!.uri],
        });
    }),
  );
  vi.mocked(releaseIncomingShareFiles).mockClear();
  mount(<ImportProbe botId="bot-share-reuse" uploadConfig={twoAttachments} />);
  vi.mocked(readDroppedFiles).mockResolvedValueOnce({ attachments: [picked("d1")], skipped: [] });
  // A dropped file takes the last slot while the share is read.
  await act(async () => fileDrop.onDrop?.({ files: [], skipped: [] }));
  await act(async () => settle());
  expect(attachments.activePendingAttachments.map((item) => item.id)).toEqual(["e1", "d1"]);
  expect(releaseIncomingShareFiles).not.toHaveBeenCalledWith(
    expect.arrayContaining([expect.objectContaining({ uri: files[0]!.uri })]),
  );
});

it("keeps a share whose read settles between a warm link's commit and its effects", async () => {
  const files = [{ uri: "file:///group/w1.txt", name: "w1.txt", mimeType: "text/plain" }];
  const share = { text: "", files, arrivedAt: Date.now(), generation: 1 };
  vi.mocked(takeIncomingShare).mockReturnValueOnce(share);
  let settle!: () => void;
  vi.mocked(readSharedFiles).mockReturnValueOnce(
    new Promise((resolve) => {
      settle = () =>
        resolve({
          attachments: [
            { id: "w1", name: "w1.txt", mimeType: "text/plain", contentBase64: "aGk=" },
          ],
          skipped: [],
          failedFiles: [],
          sources: [files[0]!.uri],
        });
    }),
  );
  /** Settles the read in the warm link's layout phase, after its commit and before its effects. */
  function SettleOnCommit({ botId }: { botId: string }) {
    useLayoutEffect(() => {
      if (botId === "bot-warm-b") settle();
    }, [botId]);
    return null;
  }
  vi.mocked(retryIncomingShare).mockClear();
  vi.mocked(releaseIncomingShareFiles).mockClear();
  mount(<ImportProbe botId="bot-warm-a" />);
  // Outside act, so React schedules the passive effects as it does on a device.
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  root.render(
    <>
      <ImportProbe botId="bot-warm-b" />
      <SettleOnCommit botId="bot-warm-b" />
    </>,
  );
  // Wait for the requeue itself: the passive effects run on the scheduler's clock, not a fixed delay.
  await vi.waitFor(() => expect(retryIncomingShare).toHaveBeenCalledWith(share));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // The share goes back to the queue, as when the read settles after the switch; it is not dropped.
  expect(retryIncomingShare).toHaveBeenCalledWith(share);
  expect(releaseIncomingShareFiles).not.toHaveBeenCalledWith(
    expect.arrayContaining([expect.objectContaining({ uri: files[0]!.uri })]),
  );
});

it("keeps a share for the committed chat when a render of another chat is discarded", async () => {
  const files = [{ uri: "file:///group/t1.txt", name: "t1.txt", mimeType: "text/plain" }];
  const share = { text: "", files, arrivedAt: Date.now(), generation: 1 };
  vi.mocked(takeIncomingShare).mockReturnValueOnce(share);
  let settle!: () => void;
  vi.mocked(readSharedFiles).mockReturnValueOnce(
    new Promise((resolve) => {
      settle = () =>
        resolve({
          attachments: [
            { id: "t1", name: "t1.txt", mimeType: "text/plain", contentBase64: "aGk=" },
          ],
          skipped: [],
          failedFiles: [],
          sources: [files[0]!.uri],
        });
    }),
  );
  const never = new Promise<never>(() => {});
  function Suspends(): null {
    use(never);
    return null;
  }
  vi.mocked(retryIncomingShare).mockClear();
  mount(
    <Suspense fallback={null}>
      <ImportProbe botId="bot-kept-a" />
    </Suspense>,
  );
  // A transition renders chat B, which suspends, so chat A stays on screen.
  await act(async () =>
    startTransition(() =>
      root.render(
        <Suspense fallback={null}>
          <ImportProbe botId="bot-kept-b" />
          <Suspends />
        </Suspense>,
      ),
    ),
  );
  await act(async () => settle());
  // The suspended render of chat B is discarded: chat A renders again.
  await act(async () =>
    root.render(
      <Suspense fallback={null}>
        <ImportProbe botId="bot-kept-a" />
      </Suspense>,
    ),
  );
  expect(retryIncomingShare).not.toHaveBeenCalledWith(share);
  const kept = committedAttachments.activePendingAttachments;
  expect(kept.map((item) => item.id)).toEqual(["t1"]);
});
