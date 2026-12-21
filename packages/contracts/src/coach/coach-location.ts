import * as z from "zod";

export const CoachCoordinates = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
export type CoachCoordinates = z.infer<typeof CoachCoordinates>;

export const CoachMapRequest = z.object({
  intent: z.enum([
    "position",
    "gym",
    "park",
    "restaurant",
    "trail",
    "run",
    "walk",
    "search",
    "directions",
    "route_steps",
  ]),
  kilometers: z.number().min(0.5).max(42.2).optional(),
  query: z.string().trim().min(2).max(200).optional(),
  startingPoint: z.string().trim().min(2).max(200).optional(),
  placeNumber: z.number().int().min(1).max(5).optional(),
});
export type CoachMapRequest = z.infer<typeof CoachMapRequest>;
export const CoachMapLookup = z.object({
  origin: CoachCoordinates.or(z.string().trim().min(2).max(200)),
  request: CoachMapRequest,
  selectedPlaceId: z.string().min(1).max(512).optional(),
});
export type CoachMapLookup = z.infer<typeof CoachMapLookup>;

const mapLink = z.url({ protocol: /^https$/ });
const CoachMapPlace = z.object({
  id: z.string().optional(),
  name: z.string(),
  address: z.string(),
  point: CoachCoordinates,
  link: mapLink,
  credits: z.array(z.object({ name: z.string(), link: mapLink.optional() })),
});
export type CoachMapPlace = z.infer<typeof CoachMapPlace>;
export const CoachMapResult = z.object({
  platform: z.literal("ios").optional(),
  status: z.enum([
    "ready",
    "choose_origin",
    "choose_destination",
    "unconfigured",
    "empty",
    "unavailable",
  ]),
  origin: CoachCoordinates.optional(),
  attribution: z.string(),
  link: mapLink.optional(),
  address: z.string().optional(),
  places: z.array(CoachMapPlace),
  route: z
    .object({
      points: z.array(CoachCoordinates).min(2),
      meters: z.number().positive(),
      warnings: z.array(z.string()),
      seconds: z.number().nonnegative().optional(),
      steps: z.array(z.string()).optional(),
    })
    .optional(),
});
export type CoachMapResult = z.infer<typeof CoachMapResult>;
