import { createHash } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it } from "vitest";
import type { CoachModel } from "./coach-model.js";
import { readCoachReceipt } from "./receipt-import.js";

const actor: Actor = {
  userId: "receipt-owner",
  spaceId: "personal-space",
  email: "receipt-owner@example.test",
  isDeploymentOwner: false,
};
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0xff, 0xd9]);
const photo = jpeg.toString("base64");
const fingerprint = createHash("sha256").update(jpeg).digest("hex");
const draft = {
  store: "Corner shop",
  items: [{ name: "Milk", quantity: 1, unit: "l", price: 1.2 }],
};
const model = (async () => draft) as unknown as CoachModel;

function stored(...trips: { recordId: string; content: object }[]) {
  const rows = trips.map((trip, index) => ({
    id: `row-${index}`,
    date: "2026-12-10",
    revision: 1,
    ...trip,
  }));
  return { coachRecord: { findMany: async () => rows } } as unknown as PrismaClient;
}

describe("readCoachReceipt", () => {
  it("returns the draft and the photo's fingerprint without a duplicate", async () => {
    const read = await readCoachReceipt(stored(), model, actor, { botId: "coach", photo });
    expect(read).toEqual({ draft, receipt: fingerprint, duplicate: null });
  });

  it("names a saved trip imported from the same photo", async () => {
    const trip = {
      kind: "shopping_trip",
      store: "Elsewhere",
      source: "receipt",
      receipt: fingerprint,
      items: [{ name: "Tea", quantity: 1, unit: "", price: 3 }],
    };
    const read = await readCoachReceipt(
      stored({ recordId: "trip-1", content: trip }),
      model,
      actor,
      {
        botId: "coach",
        photo,
      },
    );
    expect(read.duplicate).toEqual({ id: "trip-1", date: "2026-12-10" });
  });

  it("refuses a photo that is not a JPEG", async () => {
    await expect(
      readCoachReceipt(stored(), model, actor, { botId: "coach", photo: "aGVsbG8=" }),
    ).rejects.toThrow("Choose a valid JPEG photo.");
  });
});
