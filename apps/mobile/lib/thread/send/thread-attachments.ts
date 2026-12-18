import type { MenuAction } from "@expo/ui/community/menu";
import { attachmentMaxBytes, attachmentMaxCount } from "@rakazo/contracts";
import { attachmentsForThread } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useMutation } from "@tanstack/react-query";
import type { RefObject, SetStateAction } from "react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ThreadComposerHandle } from "../../../components/composer/thread-composer";
import { captureApiRequestContext, rpc } from "../../api/api";
import { registerSessionDiskCache } from "../../api/session";
import { mobileRequestOwner, subscribeMobileRequestOwner } from "../../api-request-owner";
import { releaseDroppedFile } from "../../composer/file-drop";
import {
  getIncomingShare,
  isIncomingShareCurrent,
  releaseIncomingShareFiles,
  retryIncomingShare,
  subscribeIncomingShare,
  takeIncomingShare,
} from "../../composer/incoming-share";
import type { PickedAttachment, PickSkip } from "../../composer/pick-attachments";
import {
  pickDocuments,
  pickFromLibrary,
  readDroppedFiles,
  readSharedFiles,
  takePhoto,
} from "../../composer/pick-attachments";
import { useFileDrop } from "../../composer/use-file-drop";
import { t as translate, useI18n } from "../../i18n/i18n";
import { queryClient } from "../../query/query";

export type PendingAttachment = PickedAttachment & {
  threadKey: string;
};

type Picker = (
  count: number,
  maxBytes: number,
  maxCount: number,
) => Promise<{
  attachments: PickedAttachment[];
  skipped: PickSkip[];
}>;

/** Retained drafts for inactive chats stay within this many full messages' worth of bytes;
 * past that the least recently saved chat's draft is dropped, releasing its share copies. */
const RETAINED_DRAFT_BUDGET_MESSAGES = 2;

/** A chat's unsent attachments, kept while its screen is away so leaving without sending does
 * not lose them. The text draft persists on disk; attachment bytes do not fit that file. */
const retainedDraftAttachments = new Map<string, PendingAttachment[]>();

/** The iOS share copy an imported attachment came from, released only when that attachment is
 * sent or removed. Until then an unsent share is never without its file. */
const retainedShareCopies = new Map<string, string>();

function releaseShareCopy(uri: string) {
  releaseIncomingShareFiles([{ uri, name: "", mimeType: null }]);
}

/** Every session change (sign-in, sign-out, server switch) deletes retained drafts and their
 * share copies, so another account inherits none of them. */
function clearRetainedAttachments() {
  retainedDraftAttachments.clear();
  for (const [id, uri] of retainedShareCopies) {
    retainedShareCopies.delete(id);
    releaseShareCopy(uri);
  }
}

registerSessionDiskCache(clearRetainedAttachments);

function formatAttachmentSkip(item: { name: string; reason: string }): string {
  const name = item.name === "camera" ? translate("Camera") : item.name;
  if (item.reason === "permission denied") return translate("{name} (permission denied)", { name });
  if (item.reason.startsWith("over "))
    return translate("{name} (over {limit})", { name, limit: item.reason.slice(5) });
  if (item.reason === "could not read") return translate("{name} (could not read)", { name });
  if (item.reason === "unsupported type") return translate("{name} (unsupported type)", { name });
  const maxMatch = /^max (\d+) attachments$/.exec(item.reason);
  if (maxMatch) {
    return translate("{name} (max {count} attachments)", { name, count: maxMatch[1] ?? "" });
  }
  return `${name} (${item.reason})`;
}

/** Picker and drop results belong to the exact chat visit and authenticated request owner. */
type AttachmentOptions = {
  botId?: string;
  groupId?: string;
  readOnly: boolean;
  uploadConfig?: { maxUploadSizeBytes?: number; maxAttachmentsPerMessage?: number };
  draftScope?: { apiBase: string; userId: string; threadKey: string };
};

export function useThreadAttachments(
  input: AttachmentOptions | string | undefined,
  legacyReadOnly = false,
) {
  const options = typeof input === "object" ? input : undefined;
  const threadKey = options
    ? (options.groupId ?? options.botId)
    : typeof input === "string"
      ? input
      : undefined;
  const readOnly = options?.readOnly ?? legacyReadOnly;
  const draftScope = options?.draftScope;
  useI18n();
  const owner = useSyncExternalStore(
    subscribeMobileRequestOwner,
    mobileRequestOwner,
    mobileRequestOwner,
  );
  const scopeKey = draftScope
    ? JSON.stringify([owner, draftScope.apiBase, draftScope.userId, draftScope.threadKey])
    : null;
  const stateKey = scopeKey ?? owner;
  const [stored, store] = useState(() => ({
    key: stateKey,
    files: scopeKey ? (retainedDraftAttachments.get(scopeKey) ?? []) : [],
  }));
  const pendingAttachments =
    stored.key === stateKey
      ? stored.files
      : scopeKey
        ? (retainedDraftAttachments.get(scopeKey) ?? [])
        : [];
  const pending = useRef({ key: stateKey, files: pendingAttachments });
  useLayoutEffect(() => {
    pending.current = { key: stateKey, files: pendingAttachments };
  }, [stateKey, pendingAttachments]);
  const [notice, setNotice] = useState<{
    identity: object;
    text: string | null;
  }>();
  const [config, setConfig] = useState<{
    owner: string;
    maxUploadSizeBytes?: number;
    maxAttachmentsPerMessage?: number;
  }>();
  const uploadConfig = options?.uploadConfig ?? (config?.owner === owner ? config : undefined);
  const maxBytes = attachmentMaxBytes(uploadConfig);
  const maxCount = attachmentMaxCount(uploadConfig);
  const policy = useMemo(() => ({ maxBytes, maxCount }), [maxBytes, maxCount]);
  const committedPolicy = useRef(policy);
  useLayoutEffect(() => {
    committedPolicy.current = policy;
  }, [policy]);
  const visit = useMemo(
    () => ({ key: threadKey, owner, readOnly, scopeKey }),
    [threadKey, owner, readOnly, scopeKey],
  );
  const active = useRef(visit);
  useLayoutEffect(() => {
    active.current = visit;
  }, [visit]);
  const mounted = useRef(true);
  const sequence = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const isCurrent = (expected = visit) =>
    mounted.current && active.current === expected && mobileRequestOwner() === expected.owner;
  const importingShare = useRef<object | null>(null);
  const shareImport = useMutation(
    {
      mutationFn: ({ work }: { visit: object; work: Promise<void> }) => work,
      gcTime: 0,
      retry: false,
      networkMode: "always",
    },
    queryClient,
  );
  function importIncomingShare(generation: number, onText: (text: string) => void) {
    if (importingShare.current === visit) return Promise.resolve();
    // Take the share synchronously on focus, before another screen can claim it.
    const work = readIncomingShare(generation, onText);
    return importingShare.current === visit ? shareImport.mutateAsync({ visit, work }) : work;
  }
  useEffect(() => {
    if (options?.uploadConfig) return;
    let cancelled = false;
    void bestEffort(
      "thread attachments use thread attachments",
      captureApiRequestContext().then(async (requestContext) => {
        if (cancelled || mobileRequestOwner() !== owner) return;
        const me = await rpc<{
          maxUploadSizeBytes?: number;
          maxAttachmentsPerMessage?: number;
        }>("me", undefined, {
          requestContext,
          skipSpaceAuthRecovery: true,
        });
        if (!cancelled && mobileRequestOwner() === owner)
          setConfig({ owner, maxUploadSizeBytes: me.maxUploadSizeBytes });
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [owner, options?.uploadConfig]);
  function setPendingAttachments(update: SetStateAction<PendingAttachment[]>) {
    if (!isCurrent()) return;
    const current = pending.current.key === stateKey ? pending.current.files : [];
    const files = typeof update === "function" ? update(current) : update;
    pending.current = { key: stateKey, files };
    store(pending.current);
  }
  function setAttachmentNotice(text: string | null) {
    if (isCurrent()) setNotice({ identity: visit, text });
  }
  async function addAttachments(
    picker: Picker,
    acceptsResult = () => true,
    onAccepted: (files: PendingAttachment[]) => void = () => undefined,
  ): Promise<boolean> {
    if (!threadKey || readOnly || !isCurrent()) return false;
    const count = attachmentsForThread(pending.current.files, threadKey).length;
    let result: Awaited<ReturnType<Picker>>;
    try {
      result = await picker(count, maxBytes, maxCount);
    } catch {
      result = { attachments: [], skipped: [{ name: "file", reason: "permission denied" }] };
    }
    if (!isCurrent() || !acceptsResult()) return false;
    // Concurrent reads reserve capacity when they settle, before another callback can append.
    const room = Math.max(
      0,
      committedPolicy.current.maxCount -
        attachmentsForThread(pending.current.files, threadKey).length,
    );
    const accepted = result.attachments.slice(0, room).map((file) => ({
      ...file,
      id: pending.current.files.some((existing) => existing.id === file.id)
        ? `${file.id}-${++sequence.current}`
        : file.id,
      threadKey,
    }));
    if (accepted.length) {
      onAccepted(accepted);
      setPendingAttachments([...pending.current.files, ...accepted]);
    }
    const skipped = [
      ...result.skipped,
      ...result.attachments.slice(room).map((file) => ({
        name: file.name,
        reason: `max ${committedPolicy.current.maxCount} attachments`,
      })),
    ];
    setAttachmentNotice(
      skipped.length
        ? translate("Skipped {items}", { items: skipped.map(formatAttachmentSkip).join(", ") })
        : null,
    );
    return true;
  }
  async function readIncomingShare(generation: number, onText: (text: string) => void) {
    if (!uploadConfig || !threadKey || readOnly || !isCurrent() || importingShare.current === visit)
      return;
    const shares = {
      takeIncomingShare,
      isIncomingShareCurrent,
      retryIncomingShare,
      releaseIncomingShareFiles,
    };
    const share = shares.takeIncomingShare({ generation, target: threadKey, owner });
    if (!share) return;
    importingShare.current = visit;

    let failedFiles: typeof share.files = [];
    let requeued = false;
    let sources: string[] = [];
    try {
      const accepted = await addAttachments(
        async (count, limit) => {
          const result = await readSharedFiles(share.files, count, limit, maxCount);
          sources = result.sources;
          failedFiles = result.failedFiles;
          return result;
        },
        () => shares.isIncomingShareCurrent(share) && committedPolicy.current === policy,
        (accepted) => {
          accepted.forEach((file, index) => {
            const uri = sources[index];
            if (uri) retainedShareCopies.set(file.id, uri);
          });
        },
      );
      if (!accepted || !isCurrent() || !shares.isIncomingShareCurrent(share)) {
        if (mobileRequestOwner() === owner && shares.isIncomingShareCurrent(share)) {
          requeued = true;
          shares.retryIncomingShare(share);
        }
        return;
      }
      if (share.text) onText(share.text);
      if (failedFiles.length) shares.retryIncomingShare({ ...share, text: "", files: failedFiles });
    } finally {
      const owned = new Set(retainedShareCopies.values());
      shares.releaseIncomingShareFiles(
        requeued
          ? []
          : share.files.filter(
              (file) =>
                !owned.has(file.uri) && !failedFiles.some((failed) => failed.uri === file.uri),
            ),
      );
      if (importingShare.current === visit) importingShare.current = null;
    }
  }
  useEffect(() => {
    if (!isCurrent()) return;
    if (scopeKey !== null) {
      retainedDraftAttachments.delete(scopeKey);
      if (pendingAttachments.length) retainedDraftAttachments.set(scopeKey, pendingAttachments);
      const budget = RETAINED_DRAFT_BUDGET_MESSAGES * maxBytes * maxCount;
      let total = 0;
      const bytes = (files: PendingAttachment[]) =>
        files.reduce((sum, file) => sum + Math.floor((file.contentBase64.length * 3) / 4), 0);
      for (const files of retainedDraftAttachments.values()) total += bytes(files);
      for (const [key, files] of retainedDraftAttachments) {
        if (total <= budget || key === scopeKey) break;
        retainedDraftAttachments.delete(key);
        total -= bytes(files);
      }
    }
    const unsent = new Set(pendingAttachments.map((file) => file.id));
    for (const files of retainedDraftAttachments.values())
      for (const file of files) unsent.add(file.id);
    for (const [id, uri] of retainedShareCopies) {
      if (unsent.has(id)) continue;
      retainedShareCopies.delete(id);
      releaseShareCopy(uri);
    }
  }, [pendingAttachments, scopeKey, maxBytes, maxCount, visit]);
  const attachActions: MenuAction[] = [
    { id: "library", title: translate("Photo library"), image: "photo.on.rectangle" },
    { id: "camera", title: translate("Camera"), image: "camera" },
    { id: "file", title: translate("File"), image: "doc" },
  ];
  function attachFrom(source: string) {
    const picker =
      source === "library"
        ? pickFromLibrary
        : source === "camera"
          ? takePhoto
          : source === "file"
            ? pickDocuments
            : undefined;
    if (picker) void addAttachments(picker);
  }
  useFileDrop(
    threadKey ? JSON.stringify([owner, threadKey]) : null,
    ({ files, skipped }) => {
      if (readOnly || !isCurrent()) {
        for (const file of files)
          if (file.uri)
            void bestEffort(
              "thread attachments release dropped file",
              releaseDroppedFile(file.uri),
            );
        return;
      }
      void addAttachments((count, limit) =>
        readDroppedFiles(files, count, limit, skipped, maxCount),
      );
    },
    { enabled: !readOnly && Boolean(threadKey), maxBytes, maxFiles: maxCount },
  );
  return {
    pendingAttachments,
    pendingAttachmentsRef: {
      get current() {
        return pending.current.files;
      },
    },
    setPendingAttachments,
    activePendingAttachments: attachmentsForThread(pendingAttachments, threadKey),
    attachmentNotice: notice?.identity === visit ? notice.text : null,
    setAttachmentNotice,
    attachActions,
    attachFrom,
    importIncomingShare,
    shareReady: Boolean(uploadConfig),
    shareImporting: shareImport.isPending && shareImport.variables?.visit === visit,
  };
}

/** Takes an incoming share when the chosen chat is visible and its upload limits are known. */
export function useIncomingShareImport({
  attachments,
  composerRef,
  focused,
  readOnly,
  threadKey,
  uploadConfig,
}: {
  attachments: ReturnType<typeof useThreadAttachments>;
  composerRef: RefObject<ThreadComposerHandle | null>;
  focused: boolean;
  readOnly: boolean;
  threadKey: string | undefined;
  uploadConfig?: {
    maxUploadSizeBytes?: number;
    maxAttachmentsPerMessage?: number;
  };
}) {
  const share = useSyncExternalStore(subscribeIncomingShare, getIncomingShare, getIncomingShare);
  const importShare = useEffectEvent((generation: number) =>
    attachments.importIncomingShare(generation, (text) => composerRef.current?.insert(text)),
  );
  useEffect(() => {
    if (focused && !readOnly && threadKey && share && attachments.shareReady) {
      void importShare(share.generation);
    }
  }, [focused, readOnly, threadKey, share, attachments.shareReady, uploadConfig]);
}
