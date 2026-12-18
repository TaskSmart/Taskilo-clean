// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import type { File } from "expo-file-system";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  owner: "owner-a",
  notify: (() => {}) as () => void,
  capture: vi.fn(),
  token: vi.fn(),
  namespace: vi.fn(),
  versions: vi.fn(),
  get: vi.fn(),
  remove: vi.fn(),
  write: vi.fn(),
  t: (text: string) => text,
}));
vi.mock("./api/api", () => ({
  captureApiRequestContext: mocks.capture,
  loadSessionToken: mocks.token,
}));
vi.mock("./api-request-owner", () => ({
  mobileRequestOwner: () => mocks.owner,
  subscribeMobileRequestOwner: (notify: () => void) => {
    mocks.notify = notify;
    return () => {};
  },
}));
vi.mock("./artifacts/artifact-cache-session", () => ({
  artifactCacheSession: mocks.namespace,
}));
vi.mock("./artifacts/artifact-open", () => ({ writeArtifactCacheFile: mocks.write }));
vi.mock("./artifacts/artifacts", () => ({
  getArtifactById: mocks.get,
  listArtifactVersions: mocks.versions,
  removeArtifact: mocks.remove,
}));
vi.mock("./i18n/i18n", () => ({ useI18n: () => ({ t: mocks.t }) }));
vi.mock("./api/user-error", () => ({
  errorText: (_: unknown, fallback: string) => fallback,
}));

import { useArtifactDetail } from "./artifact-detail";
import { computeArtifactPreview } from "./artifact-preview";

let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
let state: ReturnType<typeof useArtifactDetail>;
let id = "family";
const context = {
  apiBase: "https://api.example.test",
  headers: { "x-rakazo-space-id": "space-a" },
  sessionGeneration: 1,
};
const artifact = {
  id: "version-1",
  name: "Report.pdf",
  mimeType: "application/pdf",
  contentBase64: "JVBERg==",
};
function Harness() {
  state = useArtifactDetail(id);
  return (
    <div>
      {state.content.status === "ready" ? state.content.artifact.name : state.content.status}
    </div>
  );
}
async function render() {
  await act(async () => root.render(<Harness />));
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.owner = "owner-a";
  id = "family";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.capture.mockResolvedValue(context);
  mocks.token.mockResolvedValue("fake-token");
  mocks.namespace.mockResolvedValue("opaque-session");
  mocks.versions.mockResolvedValue([{ id: "version-1" }, { id: "version-2" }]);
  mocks.get.mockResolvedValue(artifact);
  mocks.remove.mockResolvedValue({ ok: true });
  mocks.write.mockReturnValue({
    uri: "file:///cache/report.pdf",
    text: vi.fn().mockResolvedValue("text"),
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
it("downloads the selected PDF with captured request scope into a session-specific cache", async () => {
  await render();
  expect(mocks.versions).toHaveBeenCalledWith("family", context);
  expect(mocks.get).toHaveBeenCalledWith("version-1", context);
  expect(mocks.write).toHaveBeenCalledWith("version-1", "application/pdf", "JVBERg==", [
    "opaque-session",
    context.apiBase,
    "space-a",
  ]);
  expect(state.content).toMatchObject({
    status: "ready",
    preview: { kind: "pdf", uri: "file:///cache/report.pdf" },
  });
  await act(async () => state.selectVersion("version-2"));
  expect(mocks.get).toHaveBeenLastCalledWith("version-2", context);
});
it("does not read PDF bytes as text", async () => {
  const text = vi.fn();
  expect(
    await computeArtifactPreview("application/pdf", {
      uri: "file:///cache/report.pdf",
      text,
    } as unknown as File),
  ).toEqual({ kind: "pdf", uri: "file:///cache/report.pdf" });
  expect(text).not.toHaveBeenCalled();
});
it("falls back to the family id when the version list is unavailable", async () => {
  mocks.versions.mockRejectedValueOnce(new Error("offline"));
  await render();
  expect(mocks.get).toHaveBeenCalledWith("family", context);
  expect(state.content.status).toBe("ready");
});
it("contains a failed content read without writing partial bytes", async () => {
  mocks.get.mockRejectedValueOnce(new Error("offline"));
  await render();
  expect(state.content).toMatchObject({
    status: "error",
    message: "Could not load this artifact.",
  });
  expect(mocks.write).not.toHaveBeenCalled();
});
it("contains a failed session capture", async () => {
  mocks.capture.mockRejectedValueOnce(new Error("signed out"));
  await render();
  expect(state.content.status).toBe("error");
  expect(mocks.get).not.toHaveBeenCalled();
});
it("never starts an old version read after the endpoint changes while listing versions", async () => {
  const pending = deferred<unknown[]>();
  mocks.versions.mockReturnValueOnce(pending.promise);
  await render();
  await act(async () => {
    mocks.owner = "owner-b";
    mocks.notify();
  });
  expect(state.content.status).toBe("ready");
  const before = mocks.get.mock.calls.length;
  await act(async () => pending.resolve([{ id: "old-version" }]));
  expect(mocks.get).toHaveBeenCalledTimes(before);
  expect(mocks.get.mock.calls.some(([version]) => version === "old-version")).toBe(false);
});
it("drops a late file before it can be written after a route changes", async () => {
  const pending = deferred<unknown>();
  mocks.get.mockReturnValueOnce(pending.promise);
  await render();
  id = "other-family";
  await render();
  const before = mocks.write.mock.calls.length;
  await act(async () => pending.resolve({ ...artifact, name: "old report" }));
  expect(mocks.write).toHaveBeenCalledTimes(before);
  expect(host.textContent).toBe("Report.pdf");
});
it("contains an away-and-back owner change before a download completes", async () => {
  const pending = deferred<unknown>();
  mocks.get.mockReturnValueOnce(pending.promise);
  await render();
  await act(async () => {
    mocks.owner = "owner-b";
    mocks.notify();
  });
  await act(async () => {
    mocks.owner = "owner-a-new-generation";
    mocks.notify();
  });
  const before = mocks.write.mock.calls.length;
  await act(async () => pending.resolve({ ...artifact, name: "old report" }));
  expect(mocks.write).toHaveBeenCalledTimes(before);
});
it("does not write a download after unmount", async () => {
  const pending = deferred<unknown>();
  mocks.get.mockReturnValueOnce(pending.promise);
  await render();
  act(() => root.render(null));
  await act(async () => pending.resolve(artifact));
  expect(mocks.write).not.toHaveBeenCalled();
});
it("refuses an old delete confirmation and serializes repeated removal", async () => {
  await render();
  const oldRemove = state.remove;
  await act(async () => {
    mocks.owner = "owner-b";
    mocks.notify();
  });
  expect(await oldRemove()).toBe(false);
  expect(mocks.remove).not.toHaveBeenCalled();
  const pending = deferred<{ ok: boolean }>();
  mocks.remove.mockReturnValueOnce(pending.promise);
  const first = state.remove();
  expect(await state.remove()).toBe(false);
  pending.resolve({ ok: true });
  expect(await first).toBe(true);
  expect(mocks.remove).toHaveBeenCalledTimes(1);
  expect(mocks.remove).toHaveBeenCalledWith("family", context);
});
it("does not navigate back in the next owner after an in-flight removal finishes", async () => {
  await render();
  const pending = deferred<{ ok: boolean }>();
  mocks.remove.mockReturnValueOnce(pending.promise);
  const first = state.remove();
  await act(async () => {
    mocks.owner = "owner-b";
    mocks.notify();
  });
  pending.resolve({ ok: true });
  expect(await first).toBe(false);
});
