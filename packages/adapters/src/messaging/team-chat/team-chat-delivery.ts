import type { PrismaClient } from "@rakazo/db";
import { storedMessageBlocks } from "@rakazo/db";

/** The final reply, including product cards the bot showed earlier in the run. */
export async function loadTeamChatReply(prisma: Pick<PrismaClient, "message">, runId: string) {
  const rows = await prisma.message.findMany({
    where: { runId, role: "bot" },
    orderBy: { seq: "asc" },
    select: { id: true, blocks: true },
  });
  const reply = rows.pop();
  if (!reply) return undefined;
  const products = rows.flatMap((row) =>
    storedMessageBlocks(row).filter((block) => block.kind === "products"),
  );
  return { id: reply.id, blocks: [...products, ...storedMessageBlocks(reply)] };
}
