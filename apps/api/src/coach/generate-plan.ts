import { randomUUID } from "node:crypto";
import type { Actor, RpcInput, RpcOutput } from "@rakazo/contracts";
import { CoachPlanProposal } from "@rakazo/contracts";
import { coachWeeklySchedule } from "@rakazo/core";
import type { CoachModel } from "./coach-model.js";
import { coachGeneratePlanInstructions } from "./generate-plan.prompt.js";
import { draftCoachPlan } from "./review-plan.js";

export function generateCoachPlan(
  run: CoachModel,
  actor: Actor,
  { botId, preferences }: RpcInput<"coach/generatePlan">,
  signal?: AbortSignal,
): Promise<RpcOutput<"coach/generatePlan">> {
  return run(actor, botId, {
    operation: "plan",
    instructions: coachGeneratePlanInstructions,
    input: preferences,
    schema: CoachPlanProposal.refine(
      (plan) =>
        plan.days.length === preferences.days &&
        plan.days.every((day) => day.minutes <= preferences.minutes),
    ),
    failure: "Coach couldn’t prepare a plan. Try again or build one manually.",
    signal,
  }).then((proposal) => {
    if (preferences.weekdays?.length) {
      const schedule = coachWeeklySchedule(proposal.days.length, preferences.weekdays);
      proposal.days.forEach((day, i) => {
        day.weekdays = schedule[i];
      });
    }
    return draftCoachPlan(randomUUID(), proposal);
  });
}

export function starterCoachPlan(): Promise<RpcOutput<"coach/starterPlan">> {
  const days = [
    { name: "Full body A", movements: ["Potty squat", "Push-up (wall)", "Dead bug"] },
    {
      name: "Full body B",
      movements: ["Low glute bridge on floor", "Push-up (wall)", "Bodyweight standing calf raise"],
    },
  ];
  return draftCoachPlan(randomUUID(), {
    name: "Bodyweight starter plan",
    goal: "Build a strength routine.",
    equipment: "Bodyweight",
    days: days.map(({ name, movements }) => ({
      name,
      minutes: 20,
      exercises: movements.map((exerciseName) => ({
        exerciseName,
        sets: 2,
        reps: 8,
        restSeconds: 60,
      })),
    })),
  });
}
