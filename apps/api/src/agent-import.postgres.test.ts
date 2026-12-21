import { randomBytes, randomUUID } from "node:crypto";
import { EncryptedSecretStore, withSecretPersistence } from "@rakazo/adapters";
import type { Actor, AgentImportCreateInput as ImportInput } from "@rakazo/contracts";
import { AgentImportCreateInput } from "@rakazo/contracts";
import { buildSkillMd, findBotTemplate } from "@rakazo/core";
import { createDb, LocalKeyProvider } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agentImportSetupState,
  createImportedBot,
  previewAgentImport,
} from "./bots/agent-import.js";
import { createBotFromTemplate, listBotTemplates } from "./bots/bot-templates.js";
import type { RouterDeps } from "./router.js";
import { createRouterContext } from "./routes/context.js";

const url = process.env.TASKILO_AGENT_IMPORT_TEST_DATABASE_URL;
if (url && !new URL(url).pathname.startsWith("/taskilo_agent_import_"))
  throw new Error("Agent import acceptance requires a dedicated taskilo_agent_import_ database");
const postgres = url ? describe : describe.skip;

postgres("atomic agent imports (PostgreSQL)", () => {
  const suffix = randomUUID();
  const userId = `import-user-${suffix}`;
  const organizationId = `import-org-${suffix}`;
  const spaceId = `import-space-${suffix}`;
  const otherSpaceId = `import-other-${suffix}`;
  const actor: Actor = { userId, spaceId, email: "import@example.test", isDeploymentOwner: false };
  const db = createDb(url!, {
    keyProvider: new LocalKeyProvider([{ id: "import-test", key: randomBytes(32) }]),
    encryptContent: true,
  });
  const secrets = new EncryptedSecretStore(randomBytes(32).toString("hex"));
  const notify = vi.fn(async () => undefined);
  const fetchKey = vi.fn<typeof fetch>(async () => new Response("{}"));
  const deps = {
    prisma: withSecretPersistence(db.prisma, secrets),
    secrets,
    env: { userModelCredentialsEnabled: true },
    events: { append: vi.fn(async () => undefined), notify },
    modelConnectionFetch: fetchKey,
  } as unknown as RouterDeps;
  const makeServices = () => createRouterContext(deps).agentImportServices;
  const basicFiles = [
    { path: ".hermes/SOUL.md", content: "Prefer clear, concise answers.\n" },
    { path: ".hermes/memories/MEMORY.md", content: "Private imported project context.\n" },
    {
      path: ".hermes/skills/review/SKILL.md",
      content: "---\nname: review\ndescription: Review a plan\n---\nAsk for the plan.\n",
    },
    {
      path: ".hermes/cron/jobs.json",
      content: JSON.stringify({
        jobs: [
          {
            id: "daily",
            name: "Daily review",
            prompt: "Use @review",
            schedule: { kind: "cron", expr: "0 9 * * *" },
          },
        ],
      }),
    },
  ];

  beforeAll(async () => {
    await db.prisma.user.create({
      data: {
        id: userId,
        name: "Import fixture",
        email: `${userId}@example.test`,
        emailVerified: false,
      },
    });
    await db.prisma.organization.create({
      data: {
        id: organizationId,
        name: "Import fixture",
        slug: organizationId,
        createdAt: new Date(),
      },
    });
    await db.prisma.member.create({
      data: {
        id: `member-${suffix}`,
        organizationId,
        userId,
        role: "owner",
        createdAt: new Date(),
      },
    });
    for (const id of [spaceId, otherSpaceId]) {
      await db.prisma.space.create({ data: { id, organizationId, name: "Fixture" } });
      await db.prisma.spaceMember.create({
        data: {
          id: `membership-${id}`,
          spaceId: id,
          organizationId,
          userId,
          role: "owner",
          createdAt: new Date(),
        },
      });
    }
  });
  afterAll(async () => {
    await db.prisma.organization.deleteMany({ where: { id: organizationId } });
    await db.prisma.user.deleteMany({ where: { id: userId } });
    await secrets.close();
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  async function request(files = basicFiles, includeSecrets = false): Promise<ImportInput> {
    const services = makeServices();
    const plan = await previewAgentImport(services, actor, {
      files,
      includeSecrets,
      skillFiles: {},
    });
    return AgentImportCreateInput.parse({
      importKey: randomUUID(),
      name: "Imported fixture",
      files,
      includeSecrets,
      selection: {
        instructions: plan.instructions.map((item) => item.id),
        memory: plan.memory.map((item) => ({ id: item.id, destination: "bot" })),
        skills: plan.skills.map((item) => item.id),
        routines: plan.routines.map((item) => item.id),
        mcpServers: plan.mcpServers.map((item) => item.id),
        apiKeys: plan.apiKeys.map((item) => item.id),
      },
    });
  }
  async function run(input: ImportInput, owner = actor) {
    const services = makeServices();
    return await createImportedBot(services, owner, input);
  }

  it("commits content, paused routines and setup messages together, with encrypted raw storage", async () => {
    const input = await request();
    const bot = await run(input);
    expect(bot.instructions).toContain("clear, concise");
    const memory = await db.prisma.memoryDocument.findFirstOrThrow({
      where: { botId: bot.id, path: "MEMORY.md" },
    });
    expect(memory.content).toContain("Private imported project");
    const raw = await db.pool.query("SELECT content FROM memory_documents WHERE id = $1", [
      memory.id,
    ]);
    expect(raw.rows[0].content).toMatch(/^rkz1:/);
    const routine = await db.prisma.routine.findFirstOrThrow({ where: { botId: bot.id } });
    expect(routine).toMatchObject({
      active: false,
      nextRunAt: null,
      webhookEnabled: false,
      githubEnabled: false,
    });
    expect(await db.prisma.agentImport.count({ where: { botId: bot.id } })).toBe(1);
    const messages = await db.prisma.message.findMany({ where: { thread: { botId: bot.id } } });
    expect(JSON.stringify(messages)).toContain("import_setup");
    expect(await db.prisma.run.count({ where: { botId: bot.id } })).toBe(0);
  });

  it("reuses an import key on retries and refuses changed choices", async () => {
    const input = await request();
    const first = await run(input);
    expect((await run(input)).id).toBe(first.id);
    await expect(run({ ...input, name: "Changed" })).rejects.toThrow("already used");
    expect(
      await db.prisma.agentImport.count({ where: { spaceId, importKey: input.importKey } }),
    ).toBe(1);
  });

  it("serializes simultaneous retries without duplicate bots", async () => {
    const input = await request();
    const results = await Promise.all([run(input), run(input)]);
    expect(results[0].id).toBe(results[1].id);
    expect(
      await db.prisma.agentImport.count({ where: { spaceId, importKey: input.importKey } }),
    ).toBe(1);
  });

  it("rolls back the bot, memory, routines and messages when seeding fails", async () => {
    const input = await request();
    const before = await db.prisma.bot.count({ where: { spaceId } });
    const services = makeServices();
    const original = services.routineRowData;
    services.routineRowData = (...args) => ({
      ...original(...args),
      spaceId: "nonexistent-fixture-space",
    });
    await expect(createImportedBot(services, actor, input)).rejects.toThrow();
    expect(await db.prisma.bot.count({ where: { spaceId } })).toBe(before);
    expect(await db.prisma.agentImport.count({ where: { importKey: input.importKey } })).toBe(0);
  });

  it("isolates retry keys and setup details by Space", async () => {
    const input = await request();
    const bot = await run(input);
    const otherActor = { ...actor, spaceId: otherSpaceId };
    const other = await run(input, otherActor);
    expect(other.id).not.toBe(bot.id);
    const services = makeServices();
    expect(await services.findBot(otherActor, bot.id)).toBeNull();
    expect(
      await agentImportSetupState(services, otherActor, {
        botId: bot.id,
        providers: [],
        serverIds: [],
        routineIds: [],
      }),
    ).toEqual({ providers: {}, serverIds: {}, routineIds: {} });
  });

  it("stores model keys encrypted and leaves MCP credentials for explicit setup", async () => {
    const input = await request(
      [
        ...basicFiles,
        { path: ".hermes/.env", content: "OPENROUTER_API_KEY=fixture-import-key\n" },
        {
          path: ".hermes/config.yaml",
          content:
            "mcp_servers:\n  docs:\n    url: https://mcp.example.test/mcp\n    headers:\n      Authorization: Bearer fixture-mcp-token\n",
        },
      ],
      true,
    );
    const bot = await run(input);
    expect(fetchKey).toHaveBeenCalledWith("https://openrouter.ai/api/v1/key", expect.anything());
    const credential = await db.prisma.userModelCredential.findFirstOrThrow({
      where: { userId, provider: "openrouter" },
    });
    const keySecret = await db.prisma.secret.findUniqueOrThrow({
      where: { id: credential.secretId },
    });
    expect(keySecret.ciphertext).not.toContain("fixture-import-key");
    expect(await secrets.load(keySecret.ciphertext, keySecret.id)).toContain("fixture-import-key");
    const server = await db.prisma.mcpServer.findFirstOrThrow({
      where: { spaceId, slug: "docs" },
      include: { secret: true },
    });
    expect(server.headers).toEqual({});
    expect(server.secretId).toBeNull();
    expect(server.secret).toBeNull();
    expect(
      JSON.stringify(await db.prisma.agentImport.findFirstOrThrow({ where: { botId: bot.id } })),
    ).not.toContain("fixture-mcp-token");
    const messages = await db.prisma.message.findMany({ where: { thread: { botId: bot.id } } });
    expect(JSON.stringify(messages)).toContain("mcp_approval");
    expect(
      await db.prisma.botMcpServer.count({ where: { botId: bot.id, serverId: server.id } }),
    ).toBe(0);
  });

  it("cleans prepared secrets after an atomic import fails", async () => {
    const input = await request(
      [
        ...basicFiles,
        { path: ".hermes/.env", content: "DEEPSEEK_API_KEY=fixture-discarded-key\n" },
      ],
      true,
    );
    const remove = vi.spyOn(secrets, "delete");
    const services = makeServices();
    const original = services.routineRowData;
    services.routineRowData = (...args) => ({
      ...original(...args),
      spaceId: "missing-fixture-space",
    });
    await expect(createImportedBot(services, actor, input)).rejects.toThrow();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(
      await db.prisma.userModelCredential.count({ where: { userId, provider: "deepseek" } }),
    ).toBe(0);
    remove.mockRestore();
  });

  async function templateOwner() {
    const id = `template-space-${randomUUID()}`;
    await db.prisma.space.create({ data: { id, organizationId, name: "Template fixture" } });
    await db.prisma.spaceMember.create({
      data: {
        id: `membership-${id}`,
        spaceId: id,
        organizationId,
        userId,
        role: "owner",
        createdAt: new Date(),
      },
    });
    return { ...actor, spaceId: id };
  }
  const briefing = findBotTemplate("morning-briefing")!;
  const templateInput = { templateId: briefing.id, version: briefing.version };
  const createTemplate = (owner: Actor, input = templateInput) =>
    createBotFromTemplate(makeServices(), async () => [], owner, input);

  it("creates a reviewed template with paused routines and returns its existing bot", async () => {
    const owner = await templateOwner();
    expect(
      (await listBotTemplates(makeServices(), owner)).find((item) => item.id === briefing.id)
        ?.botId,
    ).toBeNull();
    const first = await createTemplate(owner);
    expect(first.created).toBe(true);
    expect(first.bot.instructions).toBe(briefing.instructions);
    expect(
      await db.prisma.routine.findFirstOrThrow({ where: { botId: first.bot.id } }),
    ).toMatchObject({ active: false, nextRunAt: null });
    expect(await db.prisma.run.count({ where: { botId: first.bot.id } })).toBe(0);
    expect(await createTemplate(owner)).toMatchObject({
      created: false,
      bot: { id: first.bot.id },
    });
    expect(
      (await listBotTemplates(makeServices(), owner)).find((item) => item.id === briefing.id)
        ?.botId,
    ).toBe(first.bot.id);
  });

  it("refuses stale template content before creating anything", async () => {
    const owner = await templateOwner();
    await expect(
      createTemplate(owner, { ...templateInput, version: briefing.version + 1 }),
    ).rejects.toThrow("template changed");
    expect(await db.prisma.bot.count({ where: { spaceId: owner.spaceId } })).toBe(0);
  });

  it("serializes simultaneous creates of one template", async () => {
    const owner = await templateOwner();
    const [first, second] = await Promise.all([createTemplate(owner), createTemplate(owner)]);
    expect(first.bot.id).toBe(second.bot.id);
    expect([first.created, second.created].sort()).toEqual([false, true]);
    expect(await db.prisma.bot.count({ where: { spaceId: owner.spaceId } })).toBe(1);
  });

  it("reuses unchanged skills when replacing an archived template bot", async () => {
    const owner = await templateOwner();
    const first = await createTemplate(owner);
    const before = await db.prisma.agentSkill.findMany({ where: { spaceId: owner.spaceId } });
    expect(before).toHaveLength(briefing.skills.length);
    await db.prisma.bot.update({ where: { id: first.bot.id }, data: { archivedAt: new Date() } });
    const second = await createTemplate(owner);
    expect(second.created).toBe(true);
    expect(second.bot.id).not.toBe(first.bot.id);
    expect(
      (await db.prisma.agentSkill.findMany({ where: { spaceId: owner.spaceId } })).map(
        (row) => row.id,
      ),
    ).toEqual(before.map((row) => row.id));
  });

  it("preserves existing skills and renames the template's routine mentions on clashes", async () => {
    const owner = await templateOwner();
    const skill = briefing.skills[0]!;
    const original = await db.prisma.agentSkill.create({
      data: {
        userId,
        spaceId: owner.spaceId,
        name: skill.name,
        description: "User customization",
        content: buildSkillMd({ ...skill, body: "A different user-owned workflow." }),
        source: "user",
      },
    });
    const result = await createTemplate(owner);
    expect(
      (await db.prisma.agentSkill.findUniqueOrThrow({ where: { id: original.id } })).content,
    ).toContain("user-owned workflow");
    const imported = await db.prisma.agentSkill.findFirstOrThrow({
      where: { spaceId: owner.spaceId, id: { not: original.id } },
    });
    expect(imported.name).toBe(`${skill.name}-2`);
    expect(
      (await db.prisma.routine.findFirstOrThrow({ where: { botId: result.bot.id } })).prompt,
    ).toContain(`@${imported.name}`);
  });

  it("keeps template listings and bots within their Space", async () => {
    const owner = await templateOwner();
    const other = await templateOwner();
    const first = await createTemplate(owner);
    expect(
      (await listBotTemplates(makeServices(), other)).every((item) => item.botId === null),
    ).toBe(true);
    expect((await createTemplate(other)).bot.id).not.toBe(first.bot.id);
  });
});
