import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { JobPublisher, SandboxProvider, SecretStore } from "@rakazo/adapter-kit";
import {
  LocalAgentHomeStore,
  LocalArtifactStore,
  resolveBotWorkspacePath,
  skillReadFromTool,
} from "@rakazo/adapters";
import type { AccountExportRecord, Actor } from "@rakazo/contracts";
import { AccountExportRecordSchema, PAGE_SOURCE_MAX_BYTES } from "@rakazo/contracts";
import {
  asSystem,
  createDb,
  createOrganizationForUser,
  createSpaceForMember,
  LocalKeyProvider,
  parseComputerMode,
  readAccountExport,
  resolveNextArtifactVersion,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createOwnedArtifact, listSpaceArtifacts } from "../content/artifacts.js";
import { finishStalledSpaceDeletions } from "../spaces/space-deletion.js";
import type { AccountImportDeps } from "./account-import.js";
import { AccountImportCleanupPendingError, importAccount } from "./account-import.js";
import { buildArchive, chunked, exportFiles, manifestFor } from "./account-import.test-support.js";

const url = process.env.TASKILO_ACCOUNT_IMPORT_TEST_DATABASE_URL;
if (
  url &&
  (!["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_"))
)
  throw new Error("Account import requires a disposable local taskilo_* database");
const at = "2026-10-01T00:00:00.000Z";
function bot(id: string, extra: object = {}): AccountExportRecord {
  return AccountExportRecordSchema.parse({
    type: "bot",
    id,
    name: id,
    title: "Portable title",
    description: "Portable description",
    instructions: "Private instructions",
    selfUpdateInstructions: true,
    instructionHistory: [],
    color: "blue",
    avatarSet: "color",
    notifyOnFinish: false,
    pinned: true,
    position: 1,
    sectionId: null,
    archivedAt: null,
    parentBotId: null,
    memoryScope: "isolated",
    voiceId: null,
    autoSpeak: false,
    modelProvider: null,
    modelId: null,
    thinkingLevel: null,
    disabledBuiltinTools: ["spawn_bot"],
    teamChatAmbientEnabled: false,
    teamChatRules: "",
    crossSpaceCommunication: false,
    dailyCheckIns: false,
    fleetManagement: true,
    replyMode: "chat",
    createdAt: at,
    ...extra,
  });
}
function artifact(id = "a1", extra: object = {}): AccountExportRecord {
  return AccountExportRecordSchema.parse({
    type: "artifact",
    id,
    botId: "b1",
    groupId: null,
    name: `${id}.txt`,
    description: null,
    mimeType: "text/plain",
    size: 6,
    hash: "source-hash",
    rootArtifactId: null,
    version: 1,
    createdAt: at,
    ...extra,
  });
}
function fullRecords(): AccountExportRecord[] {
  return [
    { type: "bot_section", id: "s1", name: "Imported section", position: 0, createdAt: at },
    bot("b1", { sectionId: "s1", parentBotId: "b2", fleetManagement: false }),
    bot("b2"),
    {
      type: "chat_group",
      id: "g1",
      name: "Imported group",
      pinned: false,
      sectionId: "s1",
      archivedAt: null,
      botIds: ["b2", "b1"],
      createdAt: at,
    },
    {
      type: "thread",
      id: "t1",
      botId: "b1",
      groupId: null,
      historyCompactedUpToSeq: null,
      historyCompactionSummary: null,
      createdAt: at,
    },
    {
      type: "thread",
      id: "tg",
      botId: null,
      groupId: "g1",
      historyCompactedUpToSeq: null,
      historyCompactionSummary: null,
      createdAt: at,
    },
    {
      type: "thread",
      id: "th",
      botId: null,
      groupId: null,
      helperBotId: "b2",
      historyCompactedUpToSeq: null,
      historyCompactionSummary: null,
      createdAt: at,
    },
    {
      type: "message",
      id: "m1",
      threadId: "t1",
      seq: 7,
      role: "bot",
      blocks: [
        { kind: "text", text: "See [report](page:p1)", artifactId: "a1" },
        { kind: "subagent", status: "running", result: null },
      ],
      botId: "b1",
      replyToMessageId: null,
      replyQuote: null,
      createdAt: at,
    },
    {
      type: "message",
      id: "m2",
      threadId: "t1",
      seq: 8,
      role: "user",
      blocks: [{ kind: "text", text: "Reply" }],
      botId: null,
      replyToMessageId: "m1",
      replyQuote: "Report",
      createdAt: at,
    },
    {
      type: "page",
      id: "p1",
      botId: "b1",
      groupId: null,
      title: "Imported report",
      pinnedAt: null,
      currentVersion: 1,
      createdAt: at,
      updatedAt: at,
    },
    {
      type: "page_version",
      id: "pv1",
      pageId: "p1",
      version: 2,
      title: "Imported report",
      source: "export default function App() { return <div>Private report</div>; }",
      createdAt: at,
    },
    artifact(),
    artifact("a2", { rootArtifactId: "a1", version: 2 }),
    {
      type: "memory_document",
      id: "md1",
      botId: "b1",
      scope: "bot",
      path: "MEMORY.md",
      content: "Private memory",
      revision: 2,
      createdAt: at,
      updatedAt: at,
    },
    {
      type: "memory_revision",
      id: "mr1",
      documentId: "md1",
      revision: 1,
      content: "Earlier memory",
      sourceThreadId: "t1",
      createdAt: at,
    },
    {
      type: "routine",
      handler: null,
      id: "r1",
      botId: "b1",
      threadId: "t1",
      name: "Imported routine",
      prompt: "Do not run yet",
      crons: ["0 8 * * *"],
      timezone: "UTC",
      active: true,
      notify: true,
      inChat: false,
      messageProvider: "slack",
      eventFilters: {
        chat: { contains: ["invoice"] },
        webhook: { contains: ["deploy"] },
        watch: { where: { status: ["urgent"] } },
      },
      modelProvider: null,
      modelId: null,
      thinkingLevel: null,
      watch: { kind: "tool", tool: "list_tickets", args: {}, track: ["id", "status"] },
      endsAt: null,
      createdAt: at,
    },
    {
      type: "scratchpad_item",
      id: "sp1",
      botId: "b1",
      title: "Imported task",
      status: "open",
      notes: "Private notes",
      createdAt: at,
      updatedAt: at,
    },
    {
      type: "agent_skill",
      id: "sk1",
      name: "private-skill",
      description: "Skill",
      content: "Private skill",
      files: null,
      createdAt: at,
    },
    { type: "board", id: "board1", name: "Imported board", ticketPrefix: "IMP" },
    {
      type: "ticket",
      id: "ticket1",
      number: 9,
      title: "Imported ticket",
      description: "Private ticket",
      status: "todo",
      priority: null,
      assigneeBotId: "b1",
      createdByBotId: "b2",
      createdByExporter: true,
      createdAt: at,
      updatedAt: at,
      completedAt: null,
    },
    {
      type: "ticket_comment",
      id: "tc1",
      ticketId: "ticket1",
      authorBotId: "b1",
      authoredByExporter: false,
      body: "Private comment",
      createdAt: at,
    },
  ];
}

function pages(
  versions: number[],
  source = "export default () => <div>Private page</div>;",
  currentVersion = 9,
): AccountExportRecord[] {
  return [
    {
      type: "page",
      id: "p1",
      botId: null,
      groupId: null,
      title: "Imported\n report",
      pinnedAt: null,
      currentVersion,
      createdAt: at,
      updatedAt: at,
    },
    ...versions.map(
      (version, index): AccountExportRecord => ({
        type: "page_version",
        id: `pv${index}`,
        pageId: "p1",
        title: "Imported report",
        version,
        source,
        createdAt: at,
      }),
    ),
  ];
}

describe.skipIf(!url)("account import and rollback (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>, system: ReturnType<typeof createDb>["prisma"];
  const users: string[] = [],
    orgs: string[] = [],
    directories: string[] = [];
  beforeAll(() => {
    db = createDb(url!, {
      keyProvider: new LocalKeyProvider([{ id: "account-import-test", key: randomBytes(32) }]),
      encryptContent: true,
    });
    system = asSystem(db.prisma, "account import fixture");
  });
  afterAll(async () => {
    if (!db) return;
    await system.organization.deleteMany({ where: { id: { in: orgs } } });
    await system.spaceKey.deleteMany({
      where: { spaceId: { in: users.map((id) => `user:${id}`) } },
    });
    await system.user.deleteMany({ where: { id: { in: users } } });
    await db.prisma.$disconnect();
    await db.pool.end();
    await Promise.all(directories.map((dir) => rm(dir, { recursive: true, force: true })));
  });
  async function fixture() {
    const userId = randomUUID();
    users.push(userId);
    await system.user.create({
      data: { id: userId, name: "Importer", email: `${userId}@example.test`, emailVerified: false },
    });
    const org = await createOrganizationForUser(db.prisma, { userId, name: "Import destination" });
    orgs.push(org.id);
    const dataDir = await mkdtemp(path.join(tmpdir(), "taskilo-account-import-test-"));
    directories.push(dataDir);
    const artifacts = new LocalArtifactStore(dataDir, db.contentKeys);
    const actor: Actor = {
      userId,
      spaceId: org.id,
      email: `${userId}@example.test`,
      isDeploymentOwner: false,
    };
    const jobs = { cancel: vi.fn(async () => {}), enqueue: vi.fn(async () => {}) };
    const deps: AccountImportDeps = {
      memoryProviders: { resolve: async () => null },
      prisma: db.prisma,
      dataDir,
      home: new LocalAgentHomeStore(dataDir),
      artifacts,
      sandbox: { destroy: vi.fn(async () => {}) } as unknown as SandboxProvider,
      jobs: jobs as unknown as JobPublisher,
      secrets: { delete: vi.fn(async () => {}) } as unknown as SecretStore,
      maxArtifactBytes: 1024 * 1024,
    };
    const archive = (
      records: AccountExportRecord[],
      extras: {
        artifacts?: Array<[string, string]>;
        homes?: Array<[string, string, string]>;
        executables?: Array<{ botId: string; path: string }>;
      } = {},
    ) =>
      buildArchive(
        exportFiles(manifestFor([{ id: "source", name: "Imported Space" }]), [
          { id: "source", records, ...extras },
        ]),
      );
    const spaces = () =>
      system.space.findMany({ where: { organizationId: org.id, id: { not: org.id } } });
    return { actor, deps, artifacts, jobs, org, archive, spaces };
  }

  it("imports every record type with new ids, paused routines, encrypted content and executable homes", async () => {
    const f = await fixture();
    const result = await importAccount(
      f.deps,
      f.actor,
      chunked(
        f.archive(fullRecords(), {
          artifacts: [
            ["a1", "first"],
            ["a2", "second"],
          ],
          homes: [["b1", "bin/start.sh", "echo hello"]],
          executables: [{ botId: "b1", path: "bin/start.sh" }],
        }),
      ),
    );
    expect(result.spaces).toHaveLength(1);
    const spaceId = result.spaces[0]!.id;
    expect((await system.space.findUniqueOrThrow({ where: { id: spaceId } })).organizationId).toBe(
      f.org.id,
    );
    const bots = await system.bot.findMany({
      where: { spaceId },
      include: { computer: true, thread: true },
      orderBy: { name: "asc" },
    });
    expect(bots).toHaveLength(2);
    const b1 = bots[0]!,
      b2 = bots[1]!;
    expect(b1.id).not.toBe("b1");
    expect(b1.parentBotId).toBe(b2.id);
    expect(b1).toMatchObject({
      title: "Portable title",
      selfUpdateInstructions: true,
      instructions: "Private instructions",
      modelCredentialId: null,
    });
    expect(b1.fleetManagement).toBe(false);
    expect(b1.disabledBuiltinTools).toEqual(["spawn_bot"]);
    expect(b2.fleetManagement).toBe(true);
    expect(b2.disabledBuiltinTools).toEqual(["spawn_bot"]);
    const rows = await system.artifact.findMany({
      where: { spaceId },
      orderBy: { version: "asc" },
    });
    expect(rows).toHaveLength(2);
    expect(rows[1]!.rootArtifactId).toBe(rows[0]!.id);
    for (const [index, row] of rows.entries()) {
      expect(
        Buffer.from(
          await f.artifacts.get(row.storageKey, { ...f.actor, spaceId } as never),
        ).toString(),
      ).toBe(index ? "second" : "first");
      const raw = await readFile(path.join(f.deps.dataDir, "artifacts", spaceId, row.storageKey));
      expect(raw.includes(Buffer.from(index ? "second" : "first"))).toBe(false);
    }
    const page = await system.page.findFirstOrThrow({ where: { spaceId } });
    expect(page.currentVersion).toBe(2);
    expect(page.shareTokenHash).toBeNull();
    const messages = await system.message.findMany({
      where: { thread: { spaceId } },
      orderBy: { seq: "asc" },
    });
    expect(messages).toHaveLength(2);
    expect(messages[0]!.blocks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: `See [report](page:${page.id})`, artifactId: rows[0]!.id }),
        expect.objectContaining({ kind: "subagent", status: "failed" }),
      ]),
    );
    expect(messages[1]!.replyToMessageId).toBe(messages[0]!.id);
    expect(b1.thread!.nextMessageSeq).toBe(9);
    expect(await system.routine.findFirstOrThrow({ where: { spaceId } })).toMatchObject({
      active: false,
      messageProvider: "slack",
      eventFilters: { chat: { contains: ["invoice"] }, watch: { where: { status: ["urgent"] } } },
      webhookEnabled: false,
      githubEnabled: false,
    });
    expect(f.jobs.enqueue).not.toHaveBeenCalled();
    expect(
      await system.memoryDocument.findFirstOrThrow({
        where: { spaceId, botId: b1.id, path: "MEMORY.md" },
      }),
    ).toMatchObject({ content: "Private memory", revision: 2 });
    expect(await system.memoryRevision.count({ where: { document: { spaceId } } })).toBe(1);
    expect(await system.agentSkill.findFirstOrThrow({ where: { spaceId } })).toMatchObject({
      source: "user",
    });
    expect(await system.scratchpadItem.count({ where: { spaceId } })).toBe(1);
    const board = await system.board.findFirstOrThrow({ where: { spaceId } });
    expect(board.nextNumber).toBe(10);
    expect(await system.ticket.count({ where: { spaceId } })).toBe(1);
    expect(await system.ticketComment.count({ where: { spaceId } })).toBe(1);
    const group = await system.chatGroup.findFirstOrThrow({
      where: { spaceId },
      include: { members: { orderBy: { createdAt: "asc" } } },
    });
    expect(group.members.map((m) => m.botId)).toEqual([b2.id, b1.id]);
    const context = { ...f.actor, spaceId } as never;
    const staging = path.join(f.deps.dataDir, "verify-home");
    await f.deps.home.checkout(b1.computer!.homeKey, staging, context);
    const homeFile = path.join(
      staging,
      resolveBotWorkspacePath(parseComputerMode(b1.computer!.scope), b1.id, "bin/start.sh"),
    );
    expect(await readFile(homeFile, "utf8")).toBe("echo hello");
    const { stat } = await import("node:fs/promises");
    expect((await stat(homeFile)).mode & 0o111).toBe(0o111);
    expect(await system.secret.count({ where: { spaceId } })).toBe(0);
    await expect(
      runAsTenant({ ...f.actor, spaceId: f.org.id }, () =>
        db.prisma.bot.findUniqueOrThrow({ where: { id: b1.id } }),
      ),
    ).rejects.toThrow();
  });

  it("retains a preregistered handle when a provider write and cleanup both fail, then recovers", async () => {
    const f = await fixture();
    const put = f.artifacts.putReserved.bind(f.artifacts),
      remove = f.artifacts.remove.bind(f.artifacts);
    let storedKey = "",
      importedSpace = "";
    f.artifacts.putReserved = async (id, item, context) => {
      const registered = await system.artifact.findFirstOrThrow({
        where: { spaceId: context.spaceId, storageKey: id },
      });
      expect(registered.size).toBe(0);
      storedKey = id;
      importedSpace = context.spaceId;
      await put(id, item, context);
      throw new Error("synthetic interrupted put");
    };
    f.artifacts.remove = async () => {
      throw new Error("synthetic offline remove");
    };
    await expect(
      importAccount(
        f.deps,
        f.actor,
        chunked(f.archive([bot("b1"), artifact()], { artifacts: [["a1", "secret"]] })),
      ),
    ).rejects.toBeInstanceOf(AccountImportCleanupPendingError);
    expect(
      await system.artifact.findFirstOrThrow({ where: { storageKey: storedKey } }),
    ).toMatchObject({ spaceId: importedSpace });
    expect(
      (await system.space.findUniqueOrThrow({ where: { id: importedSpace } })).deletionClaimId,
    ).toMatch(/^space-content-deletion:/);
    expect(await system.spaceKey.count({ where: { spaceId: importedSpace } })).toBeGreaterThan(0);
    f.artifacts.remove = remove;
    await runAsSystem("recover stalled fixture deletion", () =>
      finishStalledSpaceDeletions(f.deps, new AbortController().signal),
    );
    expect(await system.space.findUnique({ where: { id: importedSpace } })).toBeNull();
    expect(await system.spaceKey.count({ where: { spaceId: importedSpace } })).toBe(0);
    expect(await readdir(path.join(f.deps.dataDir, "artifacts", importedSpace))).toEqual([]);
  });

  it("rolls back every Space, including previously finished Spaces, on a later invalid record", async () => {
    const f = await fixture();
    const files = exportFiles(
      manifestFor([
        { id: "first", name: "First" },
        { id: "second", name: "Second" },
      ]),
      [
        { id: "first", records: [bot("b1"), artifact()], artifacts: [["a1", "first"]] },
        { id: "second", records: [bot("b1"), bot("b1")] },
      ],
    );
    await expect(importAccount(f.deps, f.actor, chunked(buildArchive(files)))).rejects.toThrow();
    expect(await f.spaces()).toEqual([]);
    expect(await system.bot.count({ where: { userId: f.actor.userId } })).toBe(0);
  });
  it("rejects a received version whose root blob is absent and removes every stored handle", async () => {
    const f = await fixture();
    await expect(
      importAccount(
        f.deps,
        f.actor,
        chunked(
          f.archive([bot("b1"), artifact(), artifact("a2", { rootArtifactId: "a1", version: 2 })], {
            artifacts: [["a2", "second"]],
          }),
        ),
      ),
    ).rejects.toThrow("missing its original");
    expect(await f.spaces()).toEqual([]);
  });
  it("omits missing unreadable blobs without retaining placeholder rows", async () => {
    const f = await fixture();
    const result = await importAccount(
      f.deps,
      f.actor,
      chunked(f.archive([bot("b1"), artifact()])),
    );
    expect(await system.artifact.count({ where: { spaceId: result.spaces[0]!.id } })).toBe(0);
  });
  it("keeps imported standalone files separate from ordinary same-name versions", async () => {
    const f = await fixture();
    const result = await importAccount(
      f.deps,
      f.actor,
      chunked(
        f.archive(
          [
            bot("b1"),
            artifact("a1", { name: "email.txt", standalone: true }),
            artifact("a2", { name: "email.txt", standalone: true }),
          ],
          {
            artifacts: [
              ["a1", "first email"],
              ["a2", "second email"],
            ],
          },
        ),
      ),
    );
    const spaceId = result.spaces[0]!.id;
    const importedBot = await system.bot.findFirstOrThrow({ where: { spaceId } });
    const rows = await system.artifact.findMany({ where: { spaceId } });
    expect(rows).toHaveLength(2);
    expect(
      rows.every((row) => row.standalone && row.version === 1 && row.rootArtifactId === null),
    ).toBe(true);
    const actor = { ...f.actor, spaceId };
    await runAsTenant(actor, async () => {
      const params = { spaceId, userId: actor.userId, botId: importedBot.id, name: "email.txt" };
      expect(await resolveNextArtifactVersion(db.prisma, params)).toEqual({
        rootArtifactId: null,
        version: 1,
      });
      const input = {
        botId: importedBot.id,
        name: "email.txt",
        mimeType: "text/plain",
        contentBase64: Buffer.from("ordinary upload").toString("base64"),
      };
      const root = await createOwnedArtifact(f.deps, actor, input);
      expect(root.version).toBe(1);
      const next = await createOwnedArtifact(f.deps, actor, { ...input, name: "EMAIL.txt" });
      expect(next.version).toBe(2);
      expect(await resolveNextArtifactVersion(db.prisma, params)).toEqual({
        rootArtifactId: root.id,
        version: 3,
      });
      const listed = await listSpaceArtifacts(f.deps, actor, {});
      expect(listed.items).toHaveLength(3);
      expect(listed.items.map((item) => item.versionCount).sort()).toEqual([1, 1, 2]);
    });
    const source = await readAccountExport(db.prisma, actor.userId);
    const records = [];
    for await (const record of source.spaces.find((space) => space.id === spaceId)!.records())
      records.push(record);
    expect(
      records.filter((record) => record.type === "artifact" && record.standalone),
    ).toHaveLength(2);
    expect(
      records.filter((record) => record.type === "artifact" && !record.standalone),
    ).toHaveLength(2);
  });
  it.each([
    ["standalone version", [bot("b1"), artifact("a1", { standalone: true, version: 2 })]],
    [
      "standalone child",
      [
        bot("b1"),
        artifact("a1"),
        artifact("a2", { standalone: true, rootArtifactId: "a1", version: 2 }),
      ],
    ],
    [
      "child of standalone root",
      [
        bot("b1"),
        artifact("a1", { standalone: true }),
        artifact("a2", { rootArtifactId: "a1", version: 2 }),
      ],
    ],
  ])("rejects %s and rolls back the imported Space", async (_name, records) => {
    const f = await fixture();
    await expect(
      importAccount(f.deps, f.actor, chunked(f.archive(records as AccountExportRecord[]))),
    ).rejects.toThrow();
    expect(await f.spaces()).toEqual([]);
  });
  it("round-trips text skill references with tenant-scoped on-demand reads", async () => {
    const f = await fixture();
    const files = { "reference/guide.md": "Private imported guide", "data/sample.json": "{}" };
    const result = await importAccount(
      f.deps,
      f.actor,
      chunked(
        f.archive([
          {
            type: "agent_skill",
            id: "sk1",
            name: "Portable reference",
            description: "Read references",
            content: "Read reference/guide.md",
            files,
            createdAt: at,
          },
        ]),
      ),
    );
    const spaceId = result.spaces[0]!.id;
    const row = await system.agentSkill.findFirstOrThrow({ where: { spaceId } });
    expect(row).toMatchObject({ source: "user", files });
    expect(row.id).not.toBe("sk1");
    const owner = { spaceId, userId: f.actor.userId };
    await runAsTenant(owner, async () => {
      expect(await skillReadFromTool(db.prisma, owner, { skillId: row.id })).toMatchObject({
        files: ["data/sample.json", "reference/guide.md"],
        content: "Read reference/guide.md",
      });
      expect(
        await skillReadFromTool(db.prisma, owner, { skillId: row.id, file: "reference/guide.md" }),
      ).toEqual({
        name: "Portable reference",
        file: "reference/guide.md",
        content: files["reference/guide.md"],
      });
    });
    const other = await fixture();
    await runAsTenant({ spaceId, userId: other.actor.userId }, async () => {
      expect(
        await skillReadFromTool(
          db.prisma,
          { spaceId, userId: other.actor.userId },
          { skillId: row.id, file: "reference/guide.md" },
        ),
      ).toEqual({ error: "Skill not found." });
    });
    const source = await readAccountExport(db.prisma, f.actor.userId);
    const space = source.spaces.find((space) => space.id === spaceId)!;
    const exported = [];
    for await (const record of space.records()) exported.push(record);
    expect(exported.find((record) => record.type === "agent_skill")).toMatchObject({ files });
    expect(f.jobs.enqueue).not.toHaveBeenCalled();
  });
  it("accepts daily check-in settings but pauses imported automation", async () => {
    const f = await fixture();
    const result = await importAccount(
      f.deps,
      f.actor,
      chunked(f.archive([bot("b1", { dailyCheckIns: true, replyMode: "messages" })])),
    );
    const imported = await system.bot.findFirstOrThrow({
      where: { spaceId: result.spaces[0]!.id },
    });
    expect(imported.dailyCheckIns).toBe(false);
    expect(imported.replyMode).toBe("messages");
    expect(await system.run.count({ where: { botId: imported.id } })).toBe(0);
  });
  it.each([
    ["future bot mode", () => [{ ...bot("b1"), replyMode: "unknown-mode" }]],
    [
      "executable skill files",
      () => [
        {
          type: "agent_skill",
          id: "sk1",
          name: "skill",
          description: "",
          content: "skill",
          files: { "script.sh": "echo" },
          createdAt: at,
        },
      ],
    ],
    [
      "missing bot",
      () => [
        {
          type: "routine",
          id: "r1",
          botId: "absent",
          threadId: null,
          name: "routine",
          prompt: "prompt",
          crons: [],
          timezone: "UTC",
          active: true,
          notify: false,
          messageProvider: null,
          modelProvider: null,
          modelId: null,
          thinkingLevel: null,
          watch: null,
          createdAt: at,
        },
      ],
    ],
  ] as const)("rejects %s and cleans partial state", async (_name, records) => {
    const f = await fixture();
    await expect(
      importAccount(f.deps, f.actor, chunked(f.archive(records() as AccountExportRecord[]))),
    ).rejects.toThrow();
    expect(await f.spaces()).toEqual([]);
  });
  it("rejects duplicate manifest ids before creating any Space", async () => {
    const f = await fixture();
    await expect(
      importAccount(
        f.deps,
        f.actor,
        chunked(
          buildArchive([
            [
              "manifest.json",
              JSON.stringify(
                manifestFor([
                  { id: "same", name: "First" },
                  { id: "same", name: "Second" },
                ]),
              ),
            ],
          ]),
        ),
      ),
    ).rejects.toThrow();
    expect(await f.spaces()).toEqual([]);
  });
  it("rolls back a populated group, pages and board after a later invalid record", async () => {
    const f = await fixture();
    const records = [
      ...fullRecords(),
      {
        type: "board",
        id: "duplicate-board",
        name: "Invalid second board",
        ticketPrefix: "BAD",
      } as AccountExportRecord,
    ];
    await expect(importAccount(f.deps, f.actor, chunked(f.archive(records)))).rejects.toThrow(
      "not a readable",
    );
    expect(await f.spaces()).toEqual([]);
    expect(
      await system.chatGroupMember.count({ where: { group: { userId: f.actor.userId } } }),
    ).toBe(0);
  });
  it("rolls back a completed provider write if the metadata update fails", async () => {
    const f = await fixture();
    let failed = false;
    const delegate = f.deps.prisma.artifact;
    const replacement = new Proxy(delegate, {
      get(target, key, receiver) {
        if (key === "update")
          return async () => {
            failed = true;
            throw new Error("synthetic metadata write failure");
          };
        return Reflect.get(target, key, receiver);
      },
    });
    f.deps.prisma = new Proxy(f.deps.prisma, {
      get(target, key, receiver) {
        return key === "artifact" ? replacement : Reflect.get(target, key, receiver);
      },
    });
    await expect(
      importAccount(
        f.deps,
        f.actor,
        chunked(f.archive([bot("b1"), artifact()], { artifacts: [["a1", "secret"]] })),
      ),
    ).rejects.toThrow("metadata write failure");
    expect(failed).toBe(true);
    expect(await f.spaces()).toEqual([]);
    const folders = await readdir(path.join(f.deps.dataDir, "artifacts"));
    for (const folder of folders)
      expect(await readdir(path.join(f.deps.dataDir, "artifacts", folder))).toEqual([]);
  });
  it("cleans a completed write after cancellation and passes the signal to the store", async () => {
    const f = await fixture();
    const controller = new AbortController(),
      put = f.artifacts.putReserved.bind(f.artifacts);
    f.artifacts.putReserved = async (id, item, context) => {
      expect(context.signal).toBe(controller.signal);
      await put(id, item, context);
      controller.abort(new Error("synthetic cancelled import"));
    };
    await expect(
      importAccount(
        f.deps,
        f.actor,
        chunked(f.archive([bot("b1"), artifact()], { artifacts: [["a1", "secret"]] })),
        { signal: controller.signal },
      ),
    ).rejects.toThrow("cancelled import");
    expect(await f.spaces()).toEqual([]);
  });
  it("keeps the destination quota intact and removes Spaces created before hitting it", async () => {
    const f = await fixture();
    for (let index = 0; index < 30; index++)
      await runAsSystem("create fixture Space", () =>
        createSpaceForMember(db.prisma, {
          currentSpaceId: f.actor.spaceId,
          userId: f.actor.userId,
          name: `Existing ${index}`,
        }),
      );
    const before = (await f.spaces()).map((space) => space.id).sort();
    const archive = buildArchive([
      [
        "manifest.json",
        JSON.stringify(
          manifestFor([
            { id: "first", name: "First" },
            { id: "second", name: "Second" },
          ]),
        ),
      ],
    ]);
    await expect(importAccount(f.deps, f.actor, chunked(archive))).rejects.toThrow(
      "Space limit reached",
    );
    expect((await f.spaces()).map((space) => space.id).sort()).toEqual(before);
  });
  it("rejects a group that this installation would hide because it has too few active bots", async () => {
    const f = await fixture();
    const group: AccountExportRecord = {
      type: "chat_group",
      id: "g1",
      name: "Incomplete group",
      pinned: false,
      sectionId: null,
      archivedAt: null,
      botIds: ["b1"],
      createdAt: at,
    };
    await expect(
      importAccount(f.deps, f.actor, chunked(f.archive([bot("b1"), group]))),
    ).rejects.toThrow("enough active bots");
    expect(await f.spaces()).toEqual([]);
  });
  it("uses ownership of the created Space for rollback after the original membership changes", async () => {
    const f = await fixture();
    const fallback = await runAsSystem("create fixture Space", () =>
      createSpaceForMember(db.prisma, {
        currentSpaceId: f.actor.spaceId,
        userId: f.actor.userId,
        name: "Keep joined",
      }),
    );
    const controller = new AbortController(),
      put = f.artifacts.putReserved.bind(f.artifacts);
    f.artifacts.putReserved = async (id, item, context) => {
      await put(id, item, context);
      await system.spaceMember.delete({
        where: { spaceId_userId: { spaceId: f.actor.spaceId, userId: f.actor.userId } },
      });
      controller.abort(new Error("synthetic original membership removed"));
    };
    await expect(
      importAccount(
        f.deps,
        f.actor,
        chunked(f.archive([bot("b1"), artifact()], { artifacts: [["a1", "secret"]] })),
        { signal: controller.signal },
      ),
    ).rejects.toThrow("original membership removed");
    expect((await f.spaces()).map((space) => space.id)).toEqual([fallback.id]);
  });
  it("imports the same archive as independent copies and preserves nested ZIP workspace bytes", async () => {
    const f = await fixture();
    const inner = buildArchive([["data.bin", randomBytes(64 * 1024)]]);
    const archive = buildArchive(
      exportFiles(manifestFor([{ id: "source", name: "Copy" }]), [
        { id: "source", records: [bot("b1")], homes: [["b1", "archive.zip", inner]] },
      ]),
    );
    const first = await importAccount(f.deps, f.actor, chunked(archive));
    const second = await importAccount(f.deps, f.actor, chunked(archive));
    expect(first.spaces[0]!.id).not.toBe(second.spaces[0]!.id);
    const bots = await system.bot.findMany({
      where: { spaceId: { in: [first.spaces[0]!.id, second.spaces[0]!.id] } },
      include: { computer: true },
    });
    expect(bots).toHaveLength(2);
    expect(bots[0]!.id).not.toBe(bots[1]!.id);
    for (const bot of bots) {
      const files = [];
      for await (const file of f.deps.home.exportHome(
        bot.computer!.homeKey,
        { ...f.actor, spaceId: bot.spaceId } as never,
        { directory: `bots/${bot.id}` },
      ))
        files.push(file);
      expect(Buffer.from(files.find((file) => file.path === "archive.zip")!.content)).toEqual(
        Buffer.from(inner),
      );
    }
  });
  it("keeps all page versions, opens the newest and stores encrypted source", async () => {
    const f = await fixture();
    const result = await importAccount(f.deps, f.actor, chunked(f.archive(pages([1, 3, 2]))));
    const page = await system.page.findFirstOrThrow({
      where: { spaceId: result.spaces[0]!.id },
      include: { versions: { orderBy: { version: "asc" } } },
    });
    expect(page).toMatchObject({ title: "Imported report", currentVersion: 3 });
    expect(page.versions.map((version) => version.version)).toEqual([1, 2, 3]);
    const raw = await runAsSystem("verify encrypted imported page", () =>
      db.pool.query('SELECT source FROM page_versions WHERE "pageId"=$1', [page.id]),
    );
    expect(
      raw.rows.every(
        (row) => row.source.startsWith("rkz1:") && !row.source.includes("Private page"),
      ),
    ).toBe(true);
  });
  it("preserves source rejected by today's compiler as an error page", async () => {
    const f = await fixture();
    const result = await importAccount(f.deps, f.actor, chunked(f.archive(pages([1], "<Page"))));
    const version = await system.pageVersion.findFirstOrThrow({
      where: { page: { spaceId: result.spaces[0]!.id } },
    });
    expect(version.source).toBe("<Page");
    expect(version.code).toMatch(/^throw new Error\(/);
  });
  it.each([
    ["no version", () => pages([])],
    ["duplicate version", () => pages([1, 1])],
    ["missing page", () => pages([1]).slice(1)],
    ["oversized UTF-8 source", () => pages([1], "é".repeat(PAGE_SOURCE_MAX_BYTES / 2 + 1))],
    ["blank title", () => pages([1]).map((record) => ({ ...record, title: "\n\t" }))],
  ] as const)("rejects a page with %s and leaves no partial Space", async (_label, records) => {
    const f = await fixture();
    await expect(
      importAccount(f.deps, f.actor, chunked(f.archive(records() as AccountExportRecord[]))),
    ).rejects.toThrow();
    expect(await f.spaces()).toEqual([]);
  });
});
