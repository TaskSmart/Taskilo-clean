import type { CoachPayload } from "@rakazo/contracts";
import * as z from "zod";
import { currentApiBase, selectedSpaceId } from "../api/api";
import { currentSessionGeneration, registerSessionDiskCache } from "../api/session";
import { accountQuery, queryClient } from "../query/query";
import { coachDeviceScope, coachOwnerKey, coachSealedFile } from "./device-seal";
import { coachSerialWrites } from "./serial-writes";
import { CoachWorkoutDraftRecord } from "./workout-draft-record";

export type CoachWorkoutDraft = Omit<z.infer<typeof CoachWorkoutDraftRecord>, "owner">;

const store = coachSealedFile("coach-workout", "rakazo.coach-workout-key", CoachWorkoutDraftRecord);

let ownerFor: { scope: string; owner: Promise<string> } | undefined;

/** The owner key, worked out once per server, session and Space rather than on every write. */
function owner() {
  const scope = [currentApiBase(), currentSessionGeneration(), selectedSpaceId()].join("\n");
  if (ownerFor?.scope !== scope) {
    const pending = coachDeviceScope().then(coachOwnerKey);
    ownerFor = { scope, owner: pending };
    pending.catch(() => {
      if (ownerFor?.owner === pending) ownerFor = undefined;
    });
  }
  return ownerFor.owner;
}

type KeepInput = Omit<CoachWorkoutDraft, "entry" | "sent"> & {
  entry: CoachPayload;
  /** True when this entry is being sent to the server now, against `revision`. */
  sending?: boolean;
};

async function keepOne(draft: KeepInput) {
  const entry = CoachWorkoutDraftRecord.shape.entry.safeParse(draft.entry);
  if (!entry.success) {
    const found = await store.read();
    if (found?.id === draft.id) await store.erase();
    return;
  }
  const { sending, ...kept } = draft;
  const found = sending ? null : await readKept();
  // Until an answer moves the revision on, the copy remembers what was last sent against it, so
  // a save whose answer was lost can be recognised when the workout is resumed.
  const sent = sending
    ? { revision: draft.revision, entry: entry.data }
    : found?.id === draft.id && found.revision === draft.revision
      ? found.sent
      : undefined;
  await store.write({ ...kept, entry: entry.data, sent, owner: await owner() });
}

/** The sealed copy, or nothing when it is in a shape this version cannot read. */
function readKept() {
  return store.read().catch((error: unknown) => {
    if (error instanceof z.ZodError) return null;
    throw error;
  });
}

const writes = coachSerialWrites(keepOne, (draft: KeepInput) => refreshKept(draft.botId));
const { serialize } = writes;

/**
 * Keeps the unfinished workout on this phone, sealed, so sets done offline or before a force-quit
 * are not lost. Only an in-progress workout is kept; anything else clears what was kept. Changes
 * made while a write runs are merged, so only the newest is written next.
 */
export function keepCoachWorkout(draft: KeepInput): Promise<void> {
  return writes.keep(draft);
}

/** The workout kept on this phone for this owner and Coach, if any. */
export function keptCoachWorkout(botId: string): Promise<CoachWorkoutDraft | null> {
  return serialize(async () => {
    // A copy kept in a shape this version cannot read is set aside rather than breaking Today.
    const found = await readKept();
    if (!found || found.botId !== botId || found.owner !== (await owner())) return null;
    const { owner: _owner, ...draft } = found;
    return draft;
  });
}

/** Forgets the kept workout once the server has it, or when it is deleted or discarded. */
export function forgetCoachWorkout(botId: string, id: string) {
  return serialize(async () => {
    const found = await store.read();
    if (found?.id === id) await store.erase();
  }).then(() => refreshKept(botId));
}

/** The kept workout as a screen reads it; keeping or forgetting one refreshes this. */
export function keptCoachWorkoutQuery(botId: string) {
  return accountQuery(`coach-workout:${botId}`, () => keptCoachWorkout(botId));
}

function refreshKept(botId: string) {
  return queryClient.invalidateQueries({ queryKey: keptCoachWorkoutQuery(botId).queryKey });
}

// Another account on this phone never sees the kept workout: it is erased with the session.
registerSessionDiskCache((sameAccount) => {
  if (sameAccount) return;
  return serialize(() => store.erase());
});
