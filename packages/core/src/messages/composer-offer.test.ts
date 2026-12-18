import { describe, expect, it, vi } from "vitest";
import { appendComposerOffer, createComposerOffers } from "./composer-offer.js";

describe("composer suggestions", () => {
  it("delivers only to the mounted target and never queues an absent offer", () => {
    const offers = createComposerOffers();
    const accept = vi.fn();
    expect(offers.offer("space-a:bot-1", "lost")).toBe(false);
    const unsubscribe = offers.subscribe("space-a:bot-1", accept);
    expect(accept).not.toHaveBeenCalled();
    expect(offers.offer("space-b:bot-1", "wrong Space")).toBe(false);
    expect(offers.offer("space-a:bot-1", "review this")).toBe(true);
    expect(accept).toHaveBeenCalledExactlyOnceWith("review this");
    unsubscribe();
    expect(offers.offer("space-a:bot-1", "closed")).toBe(false);
  });
  it("bounds suggestions and preserves an existing draft", () => {
    const offers = createComposerOffers();
    const accept = vi.fn();
    offers.subscribe("target", accept);
    expect(offers.offer("target", " ")).toBe(false);
    expect(offers.offer("target", "x".repeat(64001))).toBe(false);
    expect(accept).not.toHaveBeenCalled();
    expect(appendComposerOffer("Existing draft", "New suggestion")).toBe(
      "Existing draft\n\nNew suggestion",
    );
  });
});
