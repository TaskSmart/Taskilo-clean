import { expect, it, vi } from "vitest";

const scope = vi.hoisted(() => ({
  endpoint: "https://one.example",
  login: 1,
  selection: 1,
  space: "space-1",
}));
vi.mock("./api/api", () => ({
  currentApiBase: () => scope.endpoint,
  currentSpaceSelectionGeneration: () => scope.selection,
  selectedSpaceId: () => scope.space,
}));
vi.mock("./api/session", () => ({ currentSessionGeneration: () => scope.login }));

import { offerComposerText, subscribeComposerOffer } from "./composer/composer-offer";
import { composerOfferScope } from "./composer-offer-scope";

it("isolates identical conversation IDs across endpoints, logins and Space changes", () => {
  const target = { botId: "same-id" };
  const original = composerOfferScope(target);
  const accept = vi.fn();
  const unsubscribe = subscribeComposerOffer(original, accept);
  scope.endpoint = "https://two.example";
  expect(offerComposerText(composerOfferScope(target), "wrong server")).toBe(false);
  scope.endpoint = "https://one.example";
  scope.login += 1;
  expect(offerComposerText(composerOfferScope(target), "wrong login")).toBe(false);
  scope.login -= 1;
  scope.selection += 1;
  expect(offerComposerText(composerOfferScope(target), "changed Space selection")).toBe(false);
  expect(accept).not.toHaveBeenCalled();
  unsubscribe();
});
