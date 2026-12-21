/** Equal as JSON values, whatever order an object's keys are in. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((item, index) => sameValue(item, b[index]));
  const left = Object.entries(a).filter(([, value]) => value !== undefined);
  const right = Object.entries(b).filter(([, value]) => value !== undefined);
  return (
    left.length === right.length &&
    left.every(([key, value]) => sameValue(value, (b as Record<string, unknown>)[key]))
  );
}

function sets(entry: unknown): unknown[] | undefined {
  return typeof entry === "object" && entry !== null && "sets" in entry && Array.isArray(entry.sets)
    ? entry.sets
    : undefined;
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/**
 * What was sent, with each set typed offline (an exerciseId of `name:` and its name) given the id
 * the server filed it under: the server resolves those ids on save, and nothing else differs.
 */
function asFiled(sent: unknown, saved: unknown): unknown {
  const sentSets = sets(sent);
  const savedSets = sets(saved);
  if (!sentSets || !savedSets || sentSets.length !== savedSets.length) return sent;
  return {
    ...(sent as object),
    sets: sentSets.map((set, index) => {
      const id = field(set, "exerciseId");
      const filed = savedSets[index];
      return typeof id === "string" &&
        id.startsWith("name:") &&
        field(filed, "exerciseName") === field(set, "exerciseName")
        ? { ...(set as object), exerciseId: field(filed, "exerciseId") }
        : set;
    }),
  };
}

type Kept<Entry> = {
  id: string;
  revision: number;
  entry: Entry;
  /** The last save sent for this copy, and the revision it was sent against. */
  sent?: { revision: number; entry: Entry };
};
type Saved<Entry> = { id: string; revision: number; entry: Entry };

/**
 * Which unfinished workout to resume. The copy kept on the device wins when the server has nothing
 * newer, including when the only newer server copy is exactly the save whose answer was lost: then
 * the device's later edits resume on top of that revision. Any other newer server copy (edited
 * elsewhere, or completed) wins, and the device copy is set aside.
 */
export function resumableCoachWorkout<Entry, K extends Kept<Entry>, S extends Saved<Entry>>(
  kept: K | null,
  saved: S | undefined,
): K | S | undefined {
  if (!kept) return saved;
  if (!saved || saved.id !== kept.id) return saved ?? kept;
  if (kept.revision >= saved.revision) return kept;
  const landed =
    kept.sent?.revision === kept.revision &&
    saved.revision === kept.revision + 1 &&
    sameValue(saved.entry, asFiled(kept.sent.entry, saved.entry));
  return landed ? { ...kept, revision: saved.revision, sent: undefined } : saved;
}
