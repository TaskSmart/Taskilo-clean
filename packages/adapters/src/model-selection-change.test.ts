import { describe, expect, it, vi } from "vitest";
import type { BotModelChangeDeps } from "./models/model-selection.js";
import { validateBotModelChange } from "./models/model-selection.js";

function fixture() {
  const findFirst = vi.fn(async () => null);
  const deps: BotModelChangeDeps = {
    prisma: { userModelCredential: { findFirst } } as never,
    secretStore: { load: vi.fn() },
    refreshExpiredCredential: vi.fn(),
    defaultModel: vi.fn(async () => ({ provider: "scripted", model: "scripted" })),
  };
  const input = { userId: "owner", spaceId: "space", provider: null, model: null };
  return { deps, input, findFirst };
}

describe("shared bot model changes", () => {
  it.each([
    { provider: "xai", model: null },
    { provider: null, model: "grok-4.6" },
    { provider: null, model: null, credentialId: "connection" },
  ])("rejects incomplete model settings %j before reading credentials", async (patch) => {
    const { deps, input, findFirst } = fixture();
    expect(await validateBotModelChange(deps, { ...input, ...patch })).toMatchObject({ ok: false });
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("clears the override and omitted thinking without loading a secret", async () => {
    const { deps, input } = fixture();
    expect(
      await validateBotModelChange(deps, {
        ...input,
        current: { provider: "xai", model: "grok-4.6" },
      }),
    ).toEqual({ ok: true, provider: null, model: null, thinkingLevel: null });
    expect(deps.secretStore.load).not.toHaveBeenCalled();
    expect(deps.defaultModel).not.toHaveBeenCalled();
  });

  it("preserves an unchanged saved model even when its connection is offline", async () => {
    const { deps, input, findFirst } = fixture();
    expect(
      await validateBotModelChange(deps, {
        ...input,
        provider: "xai",
        model: "legacy-saved-model",
        current: { provider: "xai", model: "legacy-saved-model" },
      }),
    ).toMatchObject({ ok: true });
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("revalidates a changed connection pin even for the same provider and model", async () => {
    const { deps, input, findFirst } = fixture();
    expect(
      await validateBotModelChange(deps, {
        ...input,
        provider: "xai",
        model: "grok-4.6",
        credentialId: "foreign",
        current: { provider: "xai", model: "grok-4.6", credentialId: "original" },
      }),
    ).toEqual({ ok: false, error: "Connect that model provider first" });
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: "foreign", userId: "owner", provider: "xai" },
      include: { userPreferences: { where: { userId: "owner" } } },
    });
  });

  it("validates thinking against the effective default when clearing the override", async () => {
    const { deps, input } = fixture();
    vi.mocked(deps.defaultModel).mockResolvedValue({ provider: "xai", model: "grok-4.6" });
    expect(
      await validateBotModelChange(deps, { ...input, thinkingLevel: "invalid" }),
    ).toMatchObject({ ok: false });
    expect(deps.defaultModel).not.toHaveBeenCalled();
    const result = await validateBotModelChange(deps, { ...input, thinkingLevel: "off" });
    expect(result).toEqual({
      ok: false,
      error: "Thinking level must be one of: low, medium, high, xhigh",
    });
    expect(deps.defaultModel).toHaveBeenCalledOnce();
  });
});
