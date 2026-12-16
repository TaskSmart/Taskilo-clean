import {
  USER_COMPUTER_SCREEN_TOOLS,
  USER_COMPUTER_SHELL_TOOL,
  USER_COMPUTER_TOOLS,
  UserComputerAppSchema,
} from "@rakazo/contracts";
import type { Prisma, PrismaClient } from "@rakazo/db";

/** A generic allow rule, auto review, and a one-time approval cannot grant persistent access. */
export async function userComputerGate(input: {
  prisma: Pick<PrismaClient, "externalEffect">;
  pairedSince: Date | null;
  spaceId: string;
  userId: string;
  blocked: boolean;
  name: string;
  args: Record<string, unknown>;
}): Promise<"deny" | "allow" | "ask"> {
  if (input.blocked || !USER_COMPUTER_TOOLS.has(input.name)) return "deny";
  if (!input.pairedSince) return "ask";
  const screen = USER_COMPUTER_SCREEN_TOOLS.has(input.name);
  const app = screen ? UserComputerAppSchema.safeParse(input.args.app) : undefined;
  if (screen && !app?.success) return "deny";
  const where: Prisma.ExternalEffectWhereInput = {
    spaceId: input.spaceId,
    run: { userId: input.userId },
    userComputerAllowance: true,
    createdAt: { gt: input.pairedSince },
    status: { in: ["approved", "executing", "completed", "uncertain"] },
    kind: screen ? { in: [...USER_COMPUTER_SCREEN_TOOLS] } : USER_COMPUTER_SHELL_TOOL,
  };
  if (!app?.success) {
    const permission = await input.prisma.externalEffect.findFirst({ where, select: { id: true } });
    return permission ? "allow" : "ask";
  }
  // request is encrypted at rest. Only the client-decrypted value is authoritative.
  let cursor: string | undefined;
  for (;;) {
    const page = await input.prisma.externalEffect.findMany({
      where,
      select: { id: true, request: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 200,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (
      page.some(
        ({ request }) =>
          request !== null &&
          typeof request === "object" &&
          !Array.isArray(request) &&
          request.app === app.data,
      )
    )
      return "allow";
    if (page.length < 200) return "ask";
    cursor = page[page.length - 1]!.id;
  }
}

/** A lost connection or unfinished live command must never be automatically replayed. */
export async function userComputerRunHasUncertainResult(
  prisma: Pick<PrismaClient, "externalEffect">,
  runId: string,
): Promise<boolean> {
  const where = { runId, kind: { in: [...USER_COMPUTER_TOOLS] } };
  if (
    await prisma.externalEffect.findFirst({
      where: { ...where, status: { in: ["executing", "uncertain"] } },
      select: { id: true },
    })
  )
    return true;
  let cursor: string | undefined;
  for (;;) {
    const page = await prisma.externalEffect.findMany({
      where: { ...where, status: "completed" },
      select: { id: true, result: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 200,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (
      page.some(
        ({ result }) =>
          result !== null &&
          typeof result === "object" &&
          !Array.isArray(result) &&
          result.running === true,
      )
    )
      return true;
    if (page.length < 200) return false;
    cursor = page[page.length - 1]!.id;
  }
}
