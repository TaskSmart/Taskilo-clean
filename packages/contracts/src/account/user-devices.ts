import { secureHttpOrigin } from "@rakazo/contracts/network-host";
import { z } from "zod";

/** Optional assertions bind a browser request to the account view that initiated it. */
export const USER_DEVICE_ACCOUNT_HEADER = "x-taskilo-device-account";

export const USER_DEVICE_OWNER_SESSION_HEADER = "x-taskilo-device-session";

export const USER_DEVICE_PATH = "/api/devices";

export const USER_DEVICE_PAIR_PATH = `${USER_DEVICE_PATH}/pair`;

export const USER_DEVICE_CONNECT_PATH = `${USER_DEVICE_PATH}/connect`;

export const USER_DEVICE_SESSION_PATH = `${USER_DEVICE_PATH}/self/session`;

export const USER_DEVICE_LIMIT = 10;

export const USER_DEVICE_PAIR_BODY_MAX_BYTES = 4096;

const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);

export const UserDeviceTokenSchema = z.string().regex(/^[a-f0-9]{64}$/);

export const UserDevicePairRequestSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[^\p{Cc}]+$/u),
  platform: z.enum(["darwin", "win32", "linux"]),
});

export const userDevicePairRequest = z.object({
  name: z.string().min(1).max(128),
  platform: z.enum(["darwin", "win32", "linux"]),
  /** A random request key reused when a pairing response is lost; never a bearer credential. */
  pairingKey: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});

export type UserDevicePairRequest = z.infer<typeof UserDevicePairRequestSchema>;

/** The token is returned once and stored only as a hash by the server. */
export const UserDevicePairResponseSchema = z.strictObject({
  deviceId: id,
  userId: id,
  token: UserDeviceTokenSchema,
});

export type UserDevicePairResponse = z.infer<typeof UserDevicePairResponseSchema>;

export const UserDeviceSummarySchema = z.strictObject({
  deviceId: id,
  platform: z.string().optional(),
  bound: z.boolean().optional(),
  name: UserDevicePairRequestSchema.shape.name,
  connected: z.boolean(),
});

export const userDeviceListSchema = z.object({
  devices: z.array(
    z.object({
      deviceId: z.string(),
      name: z.string(),
      platform: z.string().optional(),
      connected: z.boolean(),
      bound: z.boolean().optional(),
    }),
  ),
});

export type UserDeviceList = z.infer<typeof userDeviceListSchema>;

export const UserDeviceConsentSchema = z.enum(["allowed", "declined"]);

export type UserDeviceConsent = z.infer<typeof UserDeviceConsentSchema>;

/** Credentials and permissions belong to one exact server origin. */
export function userDeviceOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return secureHttpOrigin(value);
  } catch {
    return null;
  }
}

export type UserDeviceSummary = UserDeviceList["devices"][number];

export const UserDeviceListSchema = z.strictObject({
  devices: z.array(UserDeviceSummarySchema).max(USER_DEVICE_LIMIT),
});
