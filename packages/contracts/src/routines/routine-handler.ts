import * as z from "zod";
import type { CreateRoutineInput } from "./routine.js";

/** A built-in check a first-party service runs on its routine's schedule, with no model or instruction. */
export const RoutineHandler = z.enum(["coach.weekly", "coach.food", "coach.shopping"]);
export type RoutineHandler = z.infer<typeof RoutineHandler>;

/** A routine as a template or import creates it: a built-in check also names its handler, which no client input sets. */
export type TemplateRoutineInput = CreateRoutineInput & { handler?: RoutineHandler };
