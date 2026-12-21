import { createHash } from "node:crypto";
import type { AgentInputImage } from "@rakazo/adapter-kit";
import type { Actor, RpcInput, RpcOutput } from "@rakazo/contracts";
import { CoachReceiptDraft } from "@rakazo/contracts";
import { ClientError, coachSameTrip } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import type { CoachModel } from "./coach-model.js";
import { ownTrips } from "./nutrition-shopping.js";
import { coachReceiptInstructions } from "./receipt-import.prompt.js";

function receiptPhoto(encoded: string): AgentInputImage {
  const data = Buffer.from(encoded, "base64");
  if (
    data.toString("base64") !== encoded ||
    data.length < 4 ||
    data[0] !== 0xff ||
    data[1] !== 0xd8 ||
    data[2] !== 0xff ||
    data.at(-2) !== 0xff ||
    data.at(-1) !== 0xd9
  ) {
    throw new ClientError("BAD_REQUEST", "Choose a valid JPEG photo.");
  }
  return { name: "receipt.jpg", mimeType: "image/jpeg", data };
}

/** Reads a receipt photo into a draft trip for review. Nothing is saved here. */
export async function readCoachReceipt(
  prisma: PrismaClient,
  model: CoachModel,
  actor: Actor,
  input: RpcInput<"coach/nutrition/readReceipt">,
  signal?: AbortSignal,
): Promise<RpcOutput<"coach/nutrition/readReceipt">> {
  const image = receiptPhoto(input.photo);
  const receipt = createHash("sha256").update(image.data).digest("hex");
  const draft = await model(actor, input.botId, {
    operation: "meal",
    instructions: coachReceiptInstructions,
    input: {},
    image,
    schema: CoachReceiptDraft,
    failure: "Coach couldn’t read this receipt. Try again or enter the trip manually.",
    signal,
  });
  const read = { kind: "shopping_trip" as const, source: "receipt" as const, ...draft };
  const match = (await ownTrips(prisma, actor)).find(
    ({ entry }) => entry.receipt === receipt || coachSameTrip(entry, read),
  );
  return { draft, receipt, duplicate: match ? { id: match.id, date: match.date } : null };
}
