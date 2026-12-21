import * as z from "zod";
export const ComputerRuntimeStateSchema = z.object({
  graphical: z.boolean(),
  pageBrowser: z.boolean(),
  takeover: z.boolean(),
  screenCapture: z.enum(["granted", "denied", "unknown", "not_required"]),
  accessibility: z.enum(["granted", "denied", "unknown", "not_required"]),
  reason: z.string().nullable(),
  recovery: z.string().nullable(),
});

export type ComputerRuntimeState = z.infer<typeof ComputerRuntimeStateSchema>;

export const ComputerCapabilitySnapshotSchema = ComputerRuntimeStateSchema.extend({
  target: z.enum(["this-mac", "hosted", "none"]),
  provider: z.string(),
  modelImages: z.boolean().nullable(),
  heldForTakeover: z.boolean(),
});

export type ComputerCapabilitySnapshot = z.infer<typeof ComputerCapabilitySnapshotSchema>;
