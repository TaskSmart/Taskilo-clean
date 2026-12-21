import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EncryptedSecretStore, forgetPageShareSecrets, LocalArtifactStore } from "@rakazo/adapters";
import { holdSharedPageSave, pageTools } from "@rakazo/adapters/pages";
import type { Actor } from "@rakazo/contracts";
import { createDb, createGroupRepos, exportContent, LocalKeyProvider } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getPage, listPages, readSharedPage, removePage, setPageVisibility } from "./pages.js";

const url = process.env.TASKILO_PAGES_TEST_DATABASE_URL;
if (url && !new URL(url).pathname.startsWith("/taskilo_settings_pages_"))
  throw new Error("Pages acceptance requires a dedicated taskilo_settings_pages_ database");
const postgres = url ? describe : describe.skip;
postgres("Pages storage, approvals and sharing (PostgreSQL)", () => {
  const suffix = randomUUID();
  const userId = `pages-user-${suffix}`,
    organizationId = `pages-org-${suffix}`;
  const spaceId = `pages-space-${suffix}`,
    botId = `pages-bot-${suffix}`;
  const otherSpaceId = `pages-other-space-${suffix}`,
    otherBotId = `pages-other-bot-${suffix}`;
  const otherUserId = `pages-other-user-${suffix}`;
  const secrets = new EncryptedSecretStore(randomBytes(32).toString("hex"));
  const actor: Actor = { userId, spaceId, email: "pages@example.test", isDeploymentOwner: false };
  const db = createDb(url!, {
    keyProvider: new LocalKeyProvider([{ id: "pages-test", key: randomBytes(32) }]),
    encryptContent: true,
  });
  let dataDir: string;
  const deps = {
    prisma: db.prisma,
    secrets,
    get artifacts() {
      return new LocalArtifactStore(dataDir, db.contentKeys);
    },
    webOrigin: "https://app.example.test",
  };
  const ctx = {
    deps,
    run: { spaceId, userId, trigger: "user" },
    bot: { id: botId },
    thread: { groupId: null as string | null },
    secrets: ["fixture-private-value"],
    trust: { loadAutoReviewPreference: async () => ({ enabled: false, skipApprovals: false }) },
    publish: vi.fn(async () => undefined),
  };

  type Run = Parameters<typeof holdSharedPageSave>[0];
  type Request = Parameters<typeof holdSharedPageSave>[1];
  type SaveInput = Pick<Request, "args"> &
    Partial<
      Pick<Request, "nextApprovedTool" | "effectRequest" | "heldForApproval" | "fleetSummary">
    >;
  // This fixture supplies only the page tool dependencies. It has no running worker.
  const pageContext = (context: typeof ctx): Run => context as unknown as Run;
  const hold = (request: SaveInput) => holdSharedPageSave(pageContext(ctx), request as Request);
  const savePage = (context: typeof ctx, input: SaveInput) => {
    const save = pageTools.save_page;
    if (!save) throw new Error("Missing save_page handler");
    const call = { ...input, bypassApproval: false, finish: async (value: unknown) => value };
    return save(pageContext(context), call as Parameters<typeof save>[1]);
  };
  const source = (text: string) =>
    `export default function App() { return <Page title="Plan"><Text>${text}</Text></Page>; }`;
  const signal = new AbortController().signal;
  let pageId: string;
  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "pages-test-"));
    for (const id of [userId, otherUserId])
      await db.prisma.user.create({
        data: { id, name: "Pages fixture", email: `${id}@example.test`, emailVerified: false },
      });
    await db.prisma.organization.create({
      data: {
        id: organizationId,
        name: "Pages fixture",
        slug: organizationId,
        createdAt: new Date(),
      },
    });
    for (const id of [spaceId, otherSpaceId])
      await db.prisma.space.create({ data: { id, organizationId, name: "General" } });
    await db.prisma.member.create({
      data: {
        id: `member-${suffix}`,
        organizationId,
        userId,
        role: "owner",
        createdAt: new Date(),
      },
    });
    for (const id of [spaceId, otherSpaceId])
      await db.prisma.spaceMember.create({
        data: {
          id: `membership-${id}`,
          spaceId: id,
          userId,
          organizationId,
          role: "owner",
          createdAt: new Date(),
        },
      });
    for (const id of [botId, otherBotId])
      await db.prisma.bot.create({ data: { id, spaceId, userId, name: "Fixture", color: "ink" } });
  });
  afterAll(async () => {
    await db.prisma.organization.deleteMany({ where: { id: organizationId } });
    await db.prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
    await secrets.close();
    await db.prisma.$disconnect();
    await db.pool.end();
    if (dataDir) await rm(dataDir, { recursive: true, force: true });
  });
  const create = async (text = "First version", groupId: string | null = null) => {
    const saved = await savePage(
      { ...ctx, thread: { groupId } },
      { args: { title: "Plan", source: source(text) } },
    );
    expect(saved).toMatchObject({ version: 1, title: "Plan" });
    return (saved as { pageId: string }).pageId;
  };
  it("encrypts the first and subsequent version writes and exports decrypted source without share secrets", async () => {
    pageId = await create();
    let raw = (
      await db.pool.query('SELECT source, code FROM page_versions WHERE "pageId" = $1', [pageId])
    ).rows[0];
    expect(raw.source).toMatch(/^rkz1:/);
    expect(raw.code).toMatch(/^rkz1:/);
    expect(raw.source).not.toContain("First version");
    expect(
      await savePage(ctx, {
        args: { pageId, edits: [{ find: "First version", replace: "Second version" }] },
      }),
    ).toMatchObject({ version: 2 });
    raw = (
      await db.pool.query(
        'SELECT source, code FROM page_versions WHERE "pageId" = $1 AND version = 2',
        [pageId],
      )
    ).rows[0];
    expect(raw.source).toMatch(/^rkz1:/);
    const records = [];
    for await (const record of exportContent(db.prisma, { spaceId, botId })) records.push(record);
    expect(records).toContainEqual(
      expect.objectContaining({ type: "page_version", pageId, source: source("Second version") }),
    );
    expect(JSON.stringify(records)).not.toMatch(/shareTokenHash|shareSecretId|ciphertext/);
  });
  it("isolates API owner and Space access, bot source access and historical versions", async () => {
    for (const stranger of [
      { ...actor, userId: otherUserId },
      { ...actor, spaceId: otherSpaceId },
    ]) {
      await expect(getPage(deps, stranger, { pageId })).rejects.toThrow();
      expect((await listPages(db.prisma, stranger, {})).items).toEqual([]);
    }
    expect(
      await savePage({ ...ctx, bot: { id: otherBotId } }, { args: { pageId } }),
    ).toHaveProperty("error");
    const historic = await getPage(deps, actor, { pageId, version: 1 });
    expect(historic.code).toContain("First version");
    expect(historic.code).not.toContain("Second version");
    expect(historic).not.toHaveProperty("source");
  });
  it("holds shared edits for approval, strips forged versions and rejects stale approved replays", async () => {
    await setPageVisibility(deps, actor, { pageId, visibility: "link" }, signal);
    const request: SaveInput = {
      args: {
        pageId,
        approvedVersion: 999,
        edits: [{ find: "Second version", replace: "Approved version" }],
      },
    };
    expect(await hold(request)).toBeUndefined();
    expect(request).toMatchObject({
      heldForApproval: true,
      args: { approvedVersion: 2 },
      fleetSummary: { title: "Update shared page “Plan”?" },
    });
    expect(request.fleetSummary?.lines.join("\n")).toContain("Approved version");
    expect(await savePage(ctx, { args: request.args })).toMatchObject({ unchanged: true });
    expect(
      await savePage(ctx, { args: request.args, nextApprovedTool: "save_page" }),
    ).toMatchObject({ version: 3 });
    expect(
      await savePage(ctx, { args: request.args, nextApprovedTool: "save_page" }),
    ).toMatchObject({ unchanged: true });
    const replay: SaveInput = {
      args: request.args,
      nextApprovedTool: "save_page",
    };
    await hold(replay);
    expect(replay.heldForApproval).toBe(true);
  });
  it("keeps live links stable, revokes old links permanently and never shares private metadata", async () => {
    const first = await setPageVisibility(deps, actor, { pageId, visibility: "link" }, signal);
    const token = first.shareUrl!.slice(-43);
    expect(await setPageVisibility(deps, actor, { pageId, visibility: "link" }, signal)).toEqual(
      first,
    );
    const shared = await readSharedPage(db.prisma, token);
    expect(shared).toMatchObject({ title: "Plan", version: 3 });
    expect(Object.keys(shared!).sort()).toEqual([
      "code",
      "images",
      "title",
      "updatedAt",
      "version",
    ]);
    expect(shared?.images).toEqual({});
    const secret = await db.prisma.secret.findFirstOrThrow({
      where: { pageShare: { id: pageId } },
    });
    expect(secret.ciphertext).not.toContain(token);
    await setPageVisibility(deps, actor, { pageId, visibility: "private" }, signal);
    expect(await readSharedPage(db.prisma, token)).toBeNull();
    expect(await db.prisma.secret.findUnique({ where: { id: secret.id } })).toBeNull();
    const next = await setPageVisibility(deps, actor, { pageId, visibility: "link" }, signal);
    expect(next.shareUrl).not.toEqual(first.shareUrl);
    expect(await readSharedPage(db.prisma, token)).toBeNull();
    await removePage(deps, actor, pageId);
    expect(await readSharedPage(db.prisma, next.shareUrl!.slice(-43))).toBeNull();
  });
  it("rejects secret content and ambiguous or partially failing patches atomically", async () => {
    const id = await create("Repeat Repeat");
    for (const args of [
      { source: source("fixture-private-value") },
      { edits: [{ find: "Repeat", replace: "x" }] },
      {
        edits: [
          { find: "Repeat Repeat", replace: "Once" },
          { find: "Missing", replace: "x" },
        ],
      },
    ]) {
      expect(await savePage(ctx, { args: { pageId: id, ...args } })).toHaveProperty("error");
      expect(await db.prisma.page.findUniqueOrThrow({ where: { id } })).toHaveProperty(
        "currentVersion",
        1,
      );
      expect(await db.prisma.pageVersion.count({ where: { pageId: id } })).toBe(1);
    }
  });
  it("blocks a private edit if sharing is enabled between the approval gate and saving", async () => {
    const id = await create();
    const request: SaveInput = {
      args: { pageId: id, source: source("Raced update") },
    };
    await hold(request);
    expect(request.heldForApproval).toBeUndefined();
    await setPageVisibility(deps, actor, { pageId: id, visibility: "link" }, signal);
    expect(await savePage(ctx, request)).toMatchObject({ unchanged: true });
    expect(await db.prisma.page.findUniqueOrThrow({ where: { id } })).toHaveProperty(
      "currentVersion",
      1,
    );
  });
  it("group deletion revokes its Pages links and removes their sealed tokens", async () => {
    const groupId = `pages-group-${suffix}`;
    await db.prisma.chatGroup.create({ data: { id: groupId, spaceId, userId, name: "Fixture" } });
    await db.prisma.chatGroupMember.create({ data: { groupId, botId } });
    await db.prisma.thread.create({ data: { spaceId, userId, groupId } });
    const id = await create("Group", groupId);
    const shared = await setPageVisibility(deps, actor, { pageId: id, visibility: "link" }, signal);
    const removed = await createGroupRepos(db.prisma).removeGroup(actor, groupId);
    expect(removed.pageShareSecrets).toHaveLength(1);
    await forgetPageShareSecrets(secrets, removed.pageShareSecrets);
    expect(await readSharedPage(db.prisma, shared.shareUrl!.slice(-43))).toBeNull();
    expect(await db.prisma.pageVersion.count({ where: { pageId: id } })).toBe(0);
  });
});
