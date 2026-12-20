import type { ThreadMessage } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { chatExportFileName, chatMarkdown, exportChat } from "./chat-export.js";
import type { ThreadTarget } from "./thread-target.js";

const message = (fields: Partial<ThreadMessage>): ThreadMessage =>
  ({
    id: "m",
    threadId: "t",
    seq: 1,
    role: "user",
    blocks: [],
    createdAt: "2026-12-05T14:03:09.000Z",
    ...fields,
  }) as ThreadMessage;

function chatHistory(texts: readonly string[]) {
  const threadId = "thread";
  const rows = texts
    .map((text, seq) => ({
      id: String(seq),
      threadId,
      seq,
      role: "user",
      blocks: [{ kind: "text", text }],
      botId: null,
      replyToMessageId: null,
      replyQuote: null,
      runId: null,
      createdAt: new Date("2026-12-05T14:03:09.000Z"),
    }))
    .reverse();
  const findMany = vi.fn(
    async ({ where, take }: { where: { seq?: { lt: number } }; take: number }) =>
      rows.filter(({ seq }) => seq < (where.seq?.lt ?? rows.length)).slice(0, take),
  );
  const prisma = {
    message: { count: async () => rows.length, findMany },
  } as unknown as PrismaClient;
  const target: ThreadTarget = {
    kind: "group",
    groupId: "group",
    threadId,
    groupName: "Project",
    members: [],
    memberBotIds: [],
  };
  return { prisma, target, findMany };
}

describe("chat export", () => {
  it("omits private Coach cards from the conversation export", () => {
    const blocks: ThreadMessage["blocks"] = [
      { kind: "coach_summary", view: "nutrition", date: "2026-01-01" },
      { kind: "coach_check_in", check: "weekly", date: "2026-01-02" },
    ];
    expect(chatMarkdown("Conversation", [message({ blocks })], () => "Coach")).toBe(
      "# Conversation\n",
    );
  });

  it("writes each message's sender, time, text and files, leaving out activity and receipts", () => {
    const markdown = chatMarkdown(
      "Launch\n# team",
      [
        message({
          author: { id: "u", name: "Ada" },
          blocks: [
            { kind: "text", text: "Plan Friday" },
            { kind: "file", artifactId: "a", name: "brief.pdf" } as ThreadMessage["blocks"][number],
          ],
        }),
        message({ role: "bot", botId: "b", blocks: [{ kind: "steps", steps: [] }] as never }),
        message({ blocks: [{ kind: "bot_message_sent", text: "hi" }] as never }),
        message({ role: "bot", botId: "b", blocks: [{ kind: "text", text: "On it." }] }),
      ],
      (botId) => (botId === "b" ? "Chief" : undefined),
    );
    expect(markdown).toBe(
      [
        "# Launch # team",
        "**Ada** · 2026-12-05 14:03 UTC",
        "Plan Friday",
        "- brief.pdf",
        "**Chief** · 2026-12-05 14:03 UTC",
        "On it.\n",
      ].join("\n\n"),
    );
  });

  const blocksMarkdown = (blocks: unknown[]) =>
    chatMarkdown(
      "Chat",
      [message({ role: "bot", botId: "b", blocks: blocks as never })],
      () => "Chief",
    )
      .split("\n\n")
      .slice(2)
      .join("\n\n")
      .trim();

  it("writes a question with the option the person chose, and one still open", () => {
    const actions = [
      { id: "basic", label: "Basic" },
      { id: "pro", label: "Pro" },
    ];
    expect(
      blocksMarkdown([
        { kind: "ask", text: "Which plan?", actions, status: "answered", answer: "pro" },
        { kind: "ask", text: "Which month?", actions },
        { kind: "ask", text: "Which day?", status: "answered", answer: "Friday" },
        // A kind this release does not know is skipped, not a failed export.
        { kind: "retired_card", text: "Old note" },
      ]),
    ).toBe(
      [
        "Which plan?",
        "- [ ] A. Basic\n- [x] B. Pro",
        "Which month?",
        "- [ ] A. Basic\n- [ ] B. Pro",
        "Which day?",
        "> Friday",
      ].join("\n\n"),
    );
  });

  it("writes a choice's outcome and a routine change, leaving out a dismissed choice", () => {
    const options = [
      { id: "a", letter: "A", label: "Email" },
      { id: "b", letter: "B", label: "Calendar" },
    ];
    expect(
      blocksMarkdown([
        { kind: "choice", question: "Where first?", options, answerId: "b" },
        { kind: "choice", question: "Where next?", options, answerId: "_dismissed" },
        { kind: "routine_event", change: "disabled", name: "Daily digest" },
      ]),
    ).toBe(
      ["Where first?", "- [ ] A. Email\n- [x] B. Calendar", "↻ **Daily digest** ⏸"].join("\n\n"),
    );
  });

  it("exports product details as text without loading remote content", () => {
    const markdown = blocksMarkdown([
      {
        kind: "products",
        items: [
          {
            title: "Trail [pack]",
            price: "$40",
            store: "The Outlet",
            href: "https://store.example/pack",
            images: ["https://store.example/pack.jpg"],
          },
        ],
      },
    ]);
    expect(markdown).toContain("- Trail \\[pack\\]: $40 (The Outlet)");
    expect(markdown).not.toContain("store.example");
  });

  it("writes visible key-value card lines", () => {
    const markdown = chatMarkdown(
      "Flight",
      [message({ blocks: [{ kind: "card", lines: [{ k: "Flight", v: "LH 400" }] }] })],
      () => undefined,
    );
    expect(markdown).toContain("✓ **Flight** → LH 400");
  });

  it("writes what a secret card asks for and never its value", () => {
    const markdown = blocksMarkdown([
      {
        kind: "ask",
        text: "Paste your API key",
        input: "secret",
        status: "answered",
        answer: "sk-123",
      },
    ]);
    expect(markdown).toBe("🔒 Paste your API key ✓");
  });

  it("writes chat history across page boundaries in chronological order", async () => {
    const texts = Array.from({ length: 101 }, (_, seq) => `Message ${seq}`);
    const { prisma, target, findMany } = chatHistory(texts);

    const { markdown } = await exportChat(prisma, "space", target);

    expect(markdown.match(/Message \d+/g)).toEqual(texts);
    expect(findMany).toHaveBeenCalledTimes(3);
  });

  it("stops reading before the next page once escaped Markdown exceeds the RPC limit", async () => {
    const { prisma, target, findMany } = chatHistory(Array(150).fill("\\".repeat(85_000)));

    await expect(exportChat(prisma, "space", target)).rejects.toMatchObject({
      code: "chat_too_long",
    });
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it("names the file after the chat in any script", () => {
    expect(chatExportFileName("José's Chat")).toBe("josé-s-chat-chat.md");
    expect(chatExportFileName("🙂")).toBe("chat.md");
  });

  it("cuts a long chat name at a whole character with no trailing hyphen", () => {
    expect(chatExportFileName(`${"a".repeat(79)} b`)).toBe(`${"a".repeat(79)}-chat.md`);
    expect(chatExportFileName(`a${"𠀀".repeat(80)}`)).toBe(`a${"𠀀".repeat(39)}-chat.md`);
  });
});
