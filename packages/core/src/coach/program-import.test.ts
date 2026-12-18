import { CoachPlanProposal } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { parseCoachProgram } from "./program-import.js";

describe("parseCoachProgram", () => {
  it("reads a titled program with day headings, set counts, rep ranges and rest", () => {
    const { proposal, skipped } = parseCoachProgram(
      [
        "Program: Strength base",
        "",
        "Day 1: Upper (50 min)",
        "- Bench press 3x8 rest 90s",
        "- Pull-up 4 x 6-8, rest 2 min",
        "Day 2 - Lower",
        "1. Squat 5 sets of 5",
        "2. Romanian deadlift: 3×10",
      ].join("\n"),
    );
    expect(skipped).toEqual([]);
    expect(CoachPlanProposal.parse(proposal)).toEqual({
      name: "Strength base",
      goal: "",
      equipment: "",
      days: [
        {
          name: "Day 1: Upper",
          minutes: 50,
          exercises: [
            { exerciseName: "Bench press", sets: 3, reps: 8, restSeconds: 90 },
            { exerciseName: "Pull-up", sets: 4, reps: 6, restSeconds: 120 },
          ],
        },
        {
          name: "Day 2 - Lower",
          minutes: 45,
          exercises: [
            { exerciseName: "Squat", sets: 5, reps: 5, restSeconds: 60 },
            { exerciseName: "Romanian deadlift", sets: 3, reps: 10, restSeconds: 60 },
          ],
        },
      ],
    });
  });

  it("puts exercises before any heading into one workout and lists lines it cannot read", () => {
    const { proposal, skipped } = parseCoachProgram(
      "Push-ups 3x15\nStretch well afterwards\nPlank 3x1",
    );
    expect(proposal?.days).toEqual([
      {
        name: "Workout",
        minutes: 45,
        exercises: [
          { exerciseName: "Push-ups", sets: 3, reps: 15, restSeconds: 60 },
          { exerciseName: "Plank", sets: 3, reps: 1, restSeconds: 60 },
        ],
      },
    ]);
    expect(skipped).toEqual(["Stretch well afterwards"]);
  });

  it("schedules a day on the weekdays its heading names", () => {
    const { proposal } = parseCoachProgram("Mon & Thu: Upper\nBench press 3x8\nDay 2\nSquat 3x5");
    expect(proposal?.days.map(({ name, weekdays }) => [name, weekdays])).toEqual([
      ["Mon & Thu: Upper", [1, 4]],
      ["Day 2", undefined],
    ]);
  });

  it("keeps weekday headings, drops empty days and stops at seven days", () => {
    const days = [
      "Monday",
      "Tuesday:",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
      "Day 8",
    ];
    const text = days.map((day, index) => (index === 1 ? day : `${day}\nRow 3x10`)).join("\n");
    const { proposal, skipped } = parseCoachProgram(text);
    expect(proposal?.days.map(({ name }) => name)).toEqual([
      "Monday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
    ]);
    expect(skipped).toContain("Tuesday");
  });

  it("proposes nothing when no exercise has sets and reps", () => {
    expect(parseCoachProgram("Go for a long walk\nDrink water")).toEqual({
      proposal: null,
      skipped: ["Drink water"],
    });
  });

  it("keeps sets, reps and rest inside the plan's limits", () => {
    const { proposal } = parseCoachProgram("Day 1\nCarry 99x999 rest 30 min");
    expect(proposal?.days[0]?.exercises[0]).toEqual({
      exerciseName: "Carry",
      sets: 20,
      reps: 500,
      restSeconds: 900,
    });
  });
});
