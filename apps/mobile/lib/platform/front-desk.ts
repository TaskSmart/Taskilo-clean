import { currentApiBase } from "../api/api";
import { DEFAULT_API } from "../api/server-config";

export function frontDeskUrl() {
  if (process.env.EXPO_PUBLIC_TASKILO_FRONT_DESK !== "1") return null;
  const api = currentApiBase();
  if (api !== DEFAULT_API || !api.startsWith("https://")) return null;
  return new URL("/front-desk/", api).href;
}
