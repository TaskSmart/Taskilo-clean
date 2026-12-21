import {
  DEFAULT_COMPATIBLE_STT_MODEL,
  DEFAULT_COMPATIBLE_TTS_MODEL,
  EncryptedSecretStore,
  OpenAiCompatibleVoiceProvider,
  parseOpenAiCompatibleVoiceSecret,
} from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { createDb } from "@rakazo/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { VoiceDeps } from "./calls/voice.js";
import {
  listVoices,
  loadVoiceCredential,
  persistVoiceCredential,
  synthesizeVoice,
  voiceServerFor,
} from "./calls/voice.js";

const databaseUrl = process.env.TASKILO_SETTINGS_TEST_DATABASE_URL;
if (databaseUrl) {
  const url = new URL(databaseUrl);
  if (
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    !url.pathname.startsWith("/taskilo_settings_")
  )
    throw new Error("Requires a disposable local taskilo_settings_* database");
}
(databaseUrl ? describe : describe.skip)("compatible speech credentials (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const userId = `voice-owner-${suffix}`;
  const otherId = `voice-other-${suffix}`;
  const organizationId = `voice-org-${suffix}`;
  const spaceId = `voice-space-${suffix}`;
  const actor: Actor = {
    userId,
    spaceId,
    email: "owner@example.test",
    isDeploymentOwner: true,
  };
  let prisma: PrismaClient;
  let deps: VoiceDeps;
  let close: () => Promise<void>;
  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    deps = {
      prisma,
      secrets: new EncryptedSecretStore("fake-voice-acceptance-encryption-key"),
    };
    close = async () => {
      await prisma.$disconnect();
      await db.pool.end();
    };
    await prisma.user.createMany({
      data: [userId, otherId].map((id) => ({
        id,
        name: "Voice fixture",
        email: `${id}@example.test`,
        emailVerified: true,
      })),
    });
    await prisma.organization.create({
      data: {
        id: organizationId,
        name: "Voice fixture",
        slug: organizationId,
        createdAt: new Date(),
      },
    });
    await prisma.member.createMany({
      data: [userId, otherId].map((id) => ({
        id: `${id}-member`,
        organizationId,
        userId: id,
        role: "owner",
        createdAt: new Date(),
      })),
    });
    await prisma.space.create({
      data: {
        id: spaceId,
        organizationId,
        name: "Voice fixture",
        createdByUserId: userId,
      },
    });
    await prisma.spaceMember.createMany({
      data: [userId, otherId].map((id) => ({
        id: `${id}-space-member`,
        spaceId,
        organizationId,
        userId: id,
        createdAt: new Date(),
      })),
    });
  });
  beforeEach(async () => {
    await prisma.userVoiceCredential.deleteMany({
      where: { userId: { in: [userId, otherId] } },
    });
    await prisma.secret.deleteMany({
      where: { userId: { in: [userId, otherId] } },
    });
    vi.spyOn(OpenAiCompatibleVoiceProvider.prototype, "verify").mockResolvedValue({ ok: true });
    vi.spyOn(OpenAiCompatibleVoiceProvider.prototype, "listVoices").mockResolvedValue([
      { id: "af_heart", label: "Heart" },
    ]);
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    if (!prisma) return;
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.user.deleteMany({
      where: { id: { in: [userId, otherId] } },
    });
    await close();
  });
  const save = (input = {}) =>
    persistVoiceCredential(deps, actor, {
      provider: "openai-compatible",
      plaintext: "fake-speech-key",
      baseUrl: "http://127.0.0.1:8810",
      ttsModel: "kokoro",
      sttModel: "whisper-1",
      ...input,
    });

  it("encrypts the connection and returns only non-secret settings", async () => {
    const saved = await save();
    expect(saved).toMatchObject({
      provider: "openai-compatible",
      endpoint: "http://127.0.0.1:8810/v1",
      ttsModel: "kokoro",
      sttModel: "whisper-1",
      voiceId: "af_heart",
    });
    expect(JSON.stringify(saved)).not.toContain("fake-speech-key");
    const row = await prisma.userVoiceCredential.findFirstOrThrow({
      where: { userId },
    });
    const secret = await prisma.secret.findUniqueOrThrow({
      where: { id: row.secretId },
    });
    expect(secret.ciphertext).not.toContain("fake-speech-key");
    expect(
      parseOpenAiCompatibleVoiceSecret((await loadVoiceCredential(deps, actor))!.apiKey).apiKey,
    ).toBe("fake-speech-key");
    expect(await voiceServerFor(deps, actor, row)).toEqual({
      endpoint: saved.endpoint,
      ttsModel: "kokoro",
      sttModel: "whisper-1",
    });
    const speak = vi
      .spyOn(OpenAiCompatibleVoiceProvider.prototype, "synthesize")
      .mockResolvedValue({
        bytes: new Uint8Array([1]),
        mimeType: "audio/mpeg",
      });
    await synthesizeVoice(deps, actor, { text: "Hello" });
    expect(parseOpenAiCompatibleVoiceSecret(speak.mock.calls[0]![0].apiKey)).toMatchObject({
      apiKey: "fake-speech-key",
      ttsModel: "kokoro",
    });
  });
  it("lists an explicitly selected connection without a default voice and forwards filter and cancellation", async () => {
    await save();
    await prisma.userVoicePreference.updateMany({ where: { userId }, data: { isDefault: false } });
    expect(await loadVoiceCredential(deps, actor)).toBeNull();
    const listing = vi.mocked(OpenAiCompatibleVoiceProvider.prototype.listVoices);
    listing.mockClear();
    const signal = new AbortController().signal;
    expect(
      await listVoices(deps, actor, { provider: "openai-compatible", language: "de-DE" }, signal),
    ).toEqual([{ id: "af_heart", label: "Heart" }]);
    expect(listing).toHaveBeenCalledOnce();
    expect(listing.mock.calls[0]?.[1]).toMatchObject({ userId, spaceId, signal });
    expect(listing).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ userId, spaceId, signal }),
      { language: "de-DE" },
    );
    expect(parseOpenAiCompatibleVoiceSecret(listing.mock.calls[0]![0]).apiKey).toBe(
      "fake-speech-key",
    );
    listing.mockClear();
    expect(await listVoices(deps, actor, {})).toEqual([]);
    expect(listing).not.toHaveBeenCalled();
  });
  it("never lists another owner connection or an unavailable provider", async () => {
    await save();
    const listing = vi.mocked(OpenAiCompatibleVoiceProvider.prototype.listVoices);
    listing.mockClear();
    expect(
      await listVoices(
        deps,
        { ...actor, userId: otherId },
        { provider: "openai-compatible", language: "de" },
      ),
    ).toEqual([]);
    expect(await listVoices(deps, actor, { provider: "not-connected" })).toEqual([]);
    expect(listing).not.toHaveBeenCalled();
  });
  it("retains blank key and model fields only for the same canonical endpoint", async () => {
    const first = await save();
    const second = await save({
      plaintext: "",
      ttsModel: "",
      sttModel: "",
      baseUrl: "http://127.0.0.1:8810/v1/",
    });
    expect(second.id).toBe(first.id);
    expect(
      parseOpenAiCompatibleVoiceSecret((await loadVoiceCredential(deps, actor))!.apiKey),
    ).toMatchObject({
      apiKey: "fake-speech-key",
      ttsModel: "kokoro",
      sttModel: "whisper-1",
    });
    await save({
      plaintext: "",
      ttsModel: "",
      sttModel: "",
      baseUrl: "http://127.0.0.1:8811",
    });
    const moved = parseOpenAiCompatibleVoiceSecret(
      (await loadVoiceCredential(deps, actor))!.apiKey,
    );
    expect(moved.apiKey).toBeUndefined();
    expect(moved.ttsModel).toBe(DEFAULT_COMPATIBLE_TTS_MODEL);
    expect(moved.sttModel).toBe(DEFAULT_COMPATIBLE_STT_MODEL);
    expect(await prisma.userVoiceCredential.count({ where: { userId } })).toBe(1);
    expect(await prisma.secret.count({ where: { userId, kind: "voice" } })).toBe(1);
  });
  it("isolates another account even when it belongs to the same Space", async () => {
    await save();
    const other = { ...actor, userId: otherId, email: "other@example.test" };
    expect(await loadVoiceCredential(deps, other)).toBeNull();
    const row = await prisma.userVoiceCredential.findFirstOrThrow({
      where: { userId },
    });
    expect(await voiceServerFor(deps, other, row)).toBeUndefined();
  });
  it("blocks private servers for members unless the instance explicitly permits them", async () => {
    const member = { ...actor, isDeploymentOwner: false };
    const input = {
      provider: "openai-compatible",
      plaintext: "",
      baseUrl: "http://127.0.0.1:8810",
    };
    await expect(persistVoiceCredential(deps, member, input)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(OpenAiCompatibleVoiceProvider.prototype.verify).not.toHaveBeenCalled();
    expect(await prisma.userVoiceCredential.count({ where: { userId } })).toBe(0);
    await expect(
      persistVoiceCredential({ ...deps, env: { mcpAllowPrivateEndpoint: true } }, member, input),
    ).resolves.toMatchObject({ endpoint: "http://127.0.0.1:8810/v1" });
  });
  it("keeps an existing credential when validation or verification fails", async () => {
    await save();
    const first = await prisma.userVoiceCredential.findFirstOrThrow({ where: { userId } });
    await expect(save({ ttsModel: "bad\nx-header: value" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    vi.mocked(OpenAiCompatibleVoiceProvider.prototype.verify).mockResolvedValue({
      ok: false,
      message: "Rejected",
    });
    await expect(save({ plaintext: "replacement-key" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(await prisma.userVoiceCredential.count({ where: { userId } })).toBe(1);
    expect((await loadVoiceCredential(deps, actor))?.cred).toMatchObject({ id: first.id });
    expect(
      parseOpenAiCompatibleVoiceSecret((await loadVoiceCredential(deps, actor))!.apiKey).apiKey,
    ).toBe("fake-speech-key");
  });
});
