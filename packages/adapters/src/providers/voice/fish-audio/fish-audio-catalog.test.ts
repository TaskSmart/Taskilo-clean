import { deferred } from "@rakazo/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FishAudioVoiceProvider } from "./fish-audio-voice.js";

const provider = new FishAudioVoiceProvider();
const context = (signal = new AbortController().signal) => ({
  operationId: "catalog",
  traceId: "catalog",
  userId: "owner",
  spaceId: "space",
  signal,
});
const page = (id: string, meta = {}) =>
  new Response(JSON.stringify({ items: [{ _id: id, title: id }], ...meta }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Fish voice catalog", () => {
  it("filters public pages by primary language while retaining owned voices and owned duplicates", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.searchParams.get("self")) {
        expect(url.searchParams.has("language")).toBe(false);
        return page("mine");
      }
      expect(url.searchParams.get("language")).toBe("de");
      const number = Number(url.searchParams.get("page_number"));
      return page(number === 1 ? "mine" : "public", { has_more: number < 2 });
    });
    vi.stubGlobal("fetch", fetcher);
    expect(
      (await provider.listVoices("fake-key", context(), { language: "de-DE" })).map((v) => v.id),
    ).toEqual(["mine", "public"]);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it.each([undefined, "", " ", "de&self=true", "en_US", "a", "English language"])(
    "does not send an invalid filter %s",
    async (language) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          expect(new URL(String(input)).searchParams.has("language")).toBe(false);
          return page("voice");
        }),
      );
      await provider.listVoices("fake-key", context(), { language });
    },
  );

  it("prefetches at most two known public pages and retains catalog order when they finish out of order", async () => {
    const secondPage = deferred<Response>();
    let outstanding = 0;
    let peak = 0;
    const seen: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        if (url.searchParams.get("self")) return page("mine");
        const number = Number(url.searchParams.get("page_number"));
        seen.push(number);
        if (number === 1) return page("public-1", { total: 300 });
        peak = Math.max(peak, ++outstanding);
        if (number === 2)
          return secondPage.promise.finally(() => {
            outstanding--;
          });
        outstanding--;
        secondPage.resolve(page("public-2", { total: 300 }));
        return page("public-3", { total: 300 });
      }),
    );
    expect((await provider.listVoices("fake-key", context())).map((v) => v.id)).toEqual([
      "mine",
      "public-1",
      "public-2",
      "public-3",
    ]);
    expect(seen).toEqual([1, 2, 3]);
    expect(peak).toBe(2);
  });

  it("does not prefetch when has_more has no finite total", async () => {
    let active = 0;
    let peak = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        if (url.searchParams.get("self")) return page("mine");
        peak = Math.max(peak, ++active);
        await Promise.resolve();
        active--;
        const number = Number(url.searchParams.get("page_number"));
        return page(`public-${number}`, { has_more: number < 3 });
      }),
    );
    expect((await provider.listVoices("fake-key", context())).map((v) => v.id)).toHaveLength(4);
    expect(peak).toBe(1);
  });

  it.each(["network", "http"])(
    "ignores an unneeded speculative %s failure after the previous page ends the walk",
    async (failure) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = new URL(String(input));
          if (url.searchParams.get("self")) return page("mine");
          const number = Number(url.searchParams.get("page_number"));
          if (number === 1) return page("first", { total: 300 });
          if (number === 2) return page("last", { has_more: false });
          if (failure === "network") throw new Error("speculative network failure");
          return new Response("denied", { status: 401 });
        }),
      );
      expect((await provider.listVoices("fake-key", context())).map((v) => v.id)).toEqual([
        "mine",
        "first",
        "last",
      ]);
    },
  );

  it("aborts a speculative request once its preceding page has ended the walk", async () => {
    let speculative: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        if (url.searchParams.get("self")) return page("mine");
        const number = Number(url.searchParams.get("page_number"));
        if (number === 1) return page("first", { total: 300 });
        if (number === 2) return page("last", { has_more: false });
        speculative = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) =>
          speculative!.addEventListener("abort", () => reject(speculative!.reason), { once: true }),
        );
      }),
    );
    await provider.listVoices("fake-key", context());
    expect(speculative?.aborted).toBe(true);
  });

  it("aborts a sibling listing when a required page fails", async () => {
    let sibling: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (!new URL(String(input)).searchParams.get("self"))
          return new Response("denied", { status: 401 });
        sibling = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) =>
          sibling!.addEventListener("abort", () => reject(sibling!.reason), { once: true }),
        );
      }),
    );
    await expect(provider.listVoices("fake-key", context())).rejects.toThrow();
    expect(sibling?.aborted).toBe(true);
  });

  it("propagates caller cancellation", async () => {
    const abort = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason), {
              once: true,
            });
          }),
      ),
    );
    const listing = provider.listVoices("fake-key", context(abort.signal));
    const rejected = expect(listing).rejects.toThrow("cancelled");
    abort.abort(new Error("cancelled"));
    await rejected;
  });

  it("bounds a stalled catalog by the existing 20 second deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // AbortSignal.timeout uses native timers: replace only the deadline constructor.
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new Error("deadline")), ms);
      return controller.signal;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason), {
              once: true,
            });
          }),
      ),
    );
    try {
      const rejected = expect(provider.listVoices("fake-key", context())).rejects.toThrow(
        "deadline",
      );
      await vi.advanceTimersByTimeAsync(20_000);
      await rejected;
    } finally {
      timeout.mockRestore();
    }
  });
});
