import { describe, expect, it } from "vitest";
import { modelRoleChoiceKey } from "./models/model-backups.js";
import type { ModelCatalogEntry, ModelCredential } from "./models/model-connections.js";
import {
  ModelRoleSchema,
  ModelRoleSettingsSchema,
  ModelRoleUpdateSchema,
  modelRoleModelKey,
  modelRoleThinkingLevels,
  modelSupportsRole,
} from "./models/model-roles.js";

const choice = {
  provider: "fixture",
  modelId: "shared",
  credentialId: "connection-a",
  thinkingLevel: "high" as const,
};
describe("shared model roles", () => {
  it.each(["main", "approval", "computer"])("supports the %s purpose", (role) =>
    expect(ModelRoleSchema.parse(role)).toBe(role),
  );
  it("keeps separate connections for the same model and rejects repeated rows", () => {
    const second = { ...choice, credentialId: "connection-b" };
    expect(
      ModelRoleSettingsSchema.parse({ primary: null, backups: [choice, second] }).backups,
    ).toHaveLength(2);
    expect(
      ModelRoleSettingsSchema.safeParse({ primary: null, backups: [choice, choice] }).success,
    ).toBe(false);
    expect(modelRoleChoiceKey(choice)).not.toBe(modelRoleChoiceKey(second));
    expect(modelRoleModelKey(choice)).toBe(modelRoleModelKey(second));
  });
  it("allows partial saves without resetting other role settings", () =>
    expect(ModelRoleUpdateSchema.parse({ primary: null })).toEqual({ primary: null }));
  it("bounds fallback lists and validates effort", () => {
    expect(
      ModelRoleSettingsSchema.safeParse({
        primary: null,
        backups: Array.from({ length: 11 }, (_, i) => ({ ...choice, modelId: `model-${i}` })),
      }).success,
    ).toBe(false);
    expect(
      ModelRoleUpdateSchema.safeParse({ primary: { ...choice, thinkingLevel: "unknown" } }).success,
    ).toBe(false);
  });
  it("excludes explicitly text-only models from computer use", () => {
    const entry = {
      provider: "fixture",
      id: "model",
      label: "Model",
      billing: "",
      images: false,
    } satisfies ModelCatalogEntry;
    expect(modelSupportsRole(entry, "computer")).toBe(false);
    expect(modelSupportsRole(entry, "main")).toBe(true);
    expect(modelSupportsRole(entry, "approval")).toBe(true);
  });
});

it("uses the pinned compatible connection's reasoning metadata", () => {
  const catalog = [
    { provider: "openai-compatible", id: "same", reasoning: true, thinkingLevels: ["low", "high"] },
  ] as ModelCatalogEntry[];
  const credentials = [
    { id: "one", provider: "openai-compatible", reasoning: false },
    { id: "two", provider: "openai-compatible", reasoning: true, thinkingLevels: ["high"] },
  ] as ModelCredential[];
  expect(
    modelRoleThinkingLevels(catalog, credentials, {
      provider: "openai-compatible",
      modelId: "same",
      credentialId: "one",
    }),
  ).toEqual([]);
  expect(
    modelRoleThinkingLevels(catalog, credentials, {
      provider: "openai-compatible",
      modelId: "same",
      credentialId: "two",
    }),
  ).toEqual(["high"]);
});
