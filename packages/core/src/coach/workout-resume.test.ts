import { describe, expect, it } from "vitest";
import { resumableCoachWorkout } from "./workout-resume.js";

const checkpoint = { name: "Legs", status: "in_progress", sets: [{ reps: 5 }] };
const later = { name: "Legs", status: "in_progress", sets: [{ reps: 5 }, { reps: 12 }] };

describe("resumableCoachWorkout", () => {
  it("resumes the device's copy when the server never received the workout", () => {
    const kept = { id: "w1", revision: 0, entry: later };
    expect(resumableCoachWorkout(kept, undefined)).toBe(kept);
  });

  it("resumes the device's copy when it is at least as new as the server's", () => {
    const kept = { id: "w1", revision: 2, entry: later };
    expect(resumableCoachWorkout(kept, { id: "w1", revision: 2, entry: checkpoint })).toBe(kept);
  });

  it("keeps edits made after a save whose answer was lost, on top of the revision it made", () => {
    const kept = { id: "w1", revision: 2, entry: later, sent: { revision: 2, entry: checkpoint } };
    // Stored with its keys in another order, as a server may return them.
    const landed = {
      id: "w1",
      revision: 3,
      entry: { sets: [{ reps: 5 }], status: "in_progress", name: "Legs" },
    };
    expect(resumableCoachWorkout(kept, landed)).toEqual({
      id: "w1",
      revision: 3,
      entry: later,
      sent: undefined,
    });
  });

  it("recognises a lost save whose set was typed offline and filed under the catalog id", () => {
    const typed = { exerciseId: "name:Squat", exerciseName: "Squat", reps: 5 };
    const sent = { name: "Legs", status: "in_progress", sets: [typed] };
    const edited = { ...sent, sets: [typed, { ...typed, reps: 12 }] };
    const kept = { id: "w1", revision: 0, entry: edited, sent: { revision: 0, entry: sent } };
    const filed = { ...sent, sets: [{ ...typed, exerciseId: "catalog-squat" }] };
    expect(resumableCoachWorkout(kept, { id: "w1", revision: 1, entry: filed })).toEqual({
      ...kept,
      revision: 1,
      sent: undefined,
    });
    const renamed = {
      ...sent,
      sets: [{ ...typed, exerciseId: "catalog-lunge", exerciseName: "Lunge" }],
    };
    const changed = { id: "w1", revision: 1, entry: renamed };
    expect(resumableCoachWorkout(kept, changed)).toBe(changed);
  });

  it("resumes the server's copy when it was changed elsewhere or completed", () => {
    const kept = { id: "w1", revision: 2, entry: later, sent: { revision: 2, entry: checkpoint } };
    const editedElsewhere = { id: "w1", revision: 3, entry: { ...checkpoint, name: "Upper" } };
    expect(resumableCoachWorkout(kept, editedElsewhere)).toBe(editedElsewhere);
    const completed = { id: "w1", revision: 4, entry: { ...checkpoint, status: "complete" } };
    expect(resumableCoachWorkout(kept, completed)).toBe(completed);
    const other = { id: "w2", revision: 1, entry: checkpoint };
    expect(resumableCoachWorkout(kept, other)).toBe(other);
  });
});
