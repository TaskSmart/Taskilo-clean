// @vitest-environment jsdom
import type { CoachWorkout } from "@rakazo/core";
import { newCoachSet } from "@rakazo/core";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { WorkoutSession } from "./coach-session";

vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: String.raw }) }));
vi.mock("../../../../lib/query/query", () => ({
  useSpaceQueries: () => ({ coach: { entries: { queryOptions: () => ({}) } } }),
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({}) }));
vi.mock("../coach-units", () => ({ useCoachUnits: () => ({}) }));
vi.mock("./exercise-guide", () => ({ ExerciseGuide: () => null }));

it("submits just the checked exercise and opens the next one", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const save = vi.fn();
  function Session() {
    const [entry, change] = useState<CoachWorkout>({
      kind: "workout",
      status: "in_progress",
      name: "Push",
      sets: ["Press", "Press", "Fly"].map((name) => ({
        ...newCoachSet(name, name),
        plannedReps: 10,
      })),
    });
    return (
      <WorkoutSession
        entry={entry}
        date="2026-12-01"
        botId="bot"
        pending={false}
        renderSet={() => null}
        tools={null}
        onDate={() => {}}
        change={change}
        submit={(next) => {
          save(next);
          change(next);
        }}
      />
    );
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Session />));
    const action = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "Complete exercise",
    );
    expect(action).toBeDefined();
    await act(async () => action?.click());
    expect(save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        sets: [
          expect.objectContaining({ done: true, reps: 10 }),
          expect.objectContaining({ done: true, reps: 10 }),
          expect.objectContaining({ done: false, reps: 0 }),
        ],
      }),
    );
    expect(host.querySelector("section button[aria-expanded=true]")?.textContent).toContain("Fly");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
