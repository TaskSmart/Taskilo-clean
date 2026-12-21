import * as z from "zod";

export const CoachCoordinates = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
export type CoachCoordinates = z.infer<typeof CoachCoordinates>;

export const CoachMapRequest = z.object({
  intent: z.enum(["position", "gym", "park", "restaurant", "trail", "run", "walk"]),
  kilometers: z.number().min(0.5).max(42.2).optional(),
});
export type CoachMapRequest = z.infer<typeof CoachMapRequest>;
export const CoachMapLookup = z.object({
  origin: CoachCoordinates.or(z.string().trim().min(2).max(200)),
  request: CoachMapRequest,
});
export type CoachMapLookup = z.infer<typeof CoachMapLookup>;

const mapLink = z.url({ protocol: /^https$/ });
export const CoachMapResult = z.object({
  status: z.enum(["ready", "unconfigured", "empty", "unavailable"]),
  origin: CoachCoordinates.optional(),
  attribution: z.string(),
  link: mapLink.optional(),
  address: z.string().optional(),
  places: z.array(
    z.object({
      name: z.string(),
      address: z.string(),
      point: CoachCoordinates,
      link: mapLink,
      credits: z.array(z.object({ name: z.string(), link: mapLink.optional() })),
    }),
  ),
  route: z
    .object({
      points: z.array(CoachCoordinates).min(2),
      meters: z.number().positive(),
      warnings: z.array(z.string()),
    })
    .optional(),
});
export type CoachMapResult = z.infer<typeof CoachMapResult>;
