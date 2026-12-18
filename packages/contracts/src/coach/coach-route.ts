import * as z from "zod";

export const COACH_ROUTE_MAX_POINTS = 8_000;
export const COACH_RUN_MAX_MS = 24 * 60 * 60_000;

export const CoachRoutePoint = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  timestamp: z.number().int().positive(),
  startsSegment: z.boolean(),
});
export type CoachRoutePoint = z.infer<typeof CoachRoutePoint>;

export const CoachRoute = z
  .object({
    points: z.array(CoachRoutePoint).min(1).max(COACH_ROUTE_MAX_POINTS),
  })
  .refine(
    ({ points }) =>
      points.every(
        (point, index) => index === 0 || point.timestamp > points[index - 1]!.timestamp,
      ) && points.at(-1)!.timestamp - points[0]!.timestamp <= COACH_RUN_MAX_MS,
    "The run route is out of order or exceeds 24 hours.",
  );
export type CoachRoute = z.infer<typeof CoachRoute>;
