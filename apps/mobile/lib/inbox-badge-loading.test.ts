import { readFileSync } from "node:fs";
import { deferred } from "@rakazo/core/test-async";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(new URL("./inbox/use-inbox.ts", import.meta.url), "utf8");
// Exercise the screen's actual loading callback without loading native presentation modules.
const callback = source.slice(
  source.indexOf("  const loadBots ="),
  source.indexOf("  const refreshBots ="),
);
const compiled = ts.transpileModule(`${callback}\nreturn loadBots;`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

function fixture(initialSpace: string | null = "space") {
  const current = { session: 1, endpoint: 1, space: initialSpace, badge: 2 };
  let resolve!: (value: unknown) => void;
  const responseDeferred = deferred<unknown>();
  resolve = responseDeferred.resolve;
  const response = responseDeferred.promise;
  const mark = vi.fn(),
    setBots = vi.fn(),
    save = vi.fn();
  const select = vi.fn(async (space: string) => {
    current.space ??= space;
    return true;
  });
  const scope = {
    useCallback: (fn: unknown) => fn,
    spaceActionRef: { current: { busy: false, recoveryId: null } },
    inboxRequestId: { current: 0 },
    inboxLoaded: { current: false },
    searchInboxSession: () => ({ session: current.session, endpoint: current.endpoint }),
    isSearchInboxSession: (owner: { session: number; endpoint: number }) =>
      owner.session === current.session && owner.endpoint === current.endpoint,
    setInboxLoading: vi.fn(),
    setOwner: vi.fn(),
    setLoadFailure: vi.fn(),
    forgetReferrals: vi.fn(),
    localeReportedFor: null,
    checkDeviceTimezone: async () => {},
    ensureOrganizations: vi.fn(),
    needsFirstBot: () => false,
    loadFailureKind: vi.fn(),
    isRetryableError: () => false,
    currentApiBase: () => "https://example.test",
    currentSessionGeneration: () => current.session,
    currentApiEndpointGeneration: () => current.endpoint,
    appBadgeGeneration: () => current.badge,
    selectedSpaceId: () => current.space,
    selectInitialSpace: select,
    rpc: () => response,
    setBadgeLoad: mark,
    setBots,
    setBotSections: vi.fn(),
    setGroups: vi.fn(),
    setSpaces: vi.fn(),
    setMe: vi.fn(),
    setError: vi.fn(),
    retainInboxValue: (_old: unknown, value: unknown) => value,
    saveInbox: save,
    errorText: () => "error",
    t: (value: string) => value,
  };
  const load = new Function(...Object.keys(scope), compiled)(
    ...Object.values(scope),
  ) as () => Promise<void>;
  // Both RPC results use the same minimal shape: the callback consumes their respective fields.
  const answer = () =>
    resolve({
      userId: "viewer",
      spaceId: "space",
      current: { id: "space", bots: [], groups: [], botSections: [] },
      spaces: [],
    });
  return { current, mark, owner: scope.setOwner, setBots, save, select, load, answer };
}

describe("live inbox badge ownership", () => {
  it("marks a first live response only after its initial selection is saved", async () => {
    const f = fixture(null);
    const loading = f.load();
    f.answer();
    await loading;
    expect(f.select).toHaveBeenCalledWith("space");
    expect(f.mark).toHaveBeenCalledWith({ generation: 2 });
    expect(f.owner).toHaveBeenCalledWith({ session: 1, endpoint: 1 });
    expect(f.save.mock.calls[0]?.[0]).toMatchObject({ spaceId: "space", selectionId: "space" });
    expect(f.save).toHaveBeenCalledOnce();
  });
  it.each(["session", "endpoint", "space"] as const)(
    "discards a response after the %s changes",
    async (boundary) => {
      const f = fixture();
      const loading = f.load();
      if (boundary === "space") f.current.space = "other";
      else f.current[boundary]++;
      f.answer();
      await loading;
      expect(f.mark).not.toHaveBeenCalled();
      expect(f.setBots).not.toHaveBeenCalled();
      expect(f.save).not.toHaveBeenCalled();
    },
  );
  it("discards a response if selection changes while the initial selection is being saved", async () => {
    const f = fixture(null);
    f.select.mockImplementationOnce(async () => {
      f.current.space = "other";
      return true;
    });
    const loading = f.load();
    f.answer();
    await loading;
    expect(f.mark).not.toHaveBeenCalled();
    expect(f.save).not.toHaveBeenCalled();
  });
  it("keeps the request's badge generation so a foreground push invalidates that response", async () => {
    const f = fixture();
    const loading = f.load();
    f.current.badge++;
    f.answer();
    await loading;
    expect(f.mark).toHaveBeenCalledWith(expect.objectContaining({ generation: 2 }));
  });
});
