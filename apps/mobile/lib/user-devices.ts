import { userDeviceOrigin } from "@rakazo/contracts";
import { UserDevicesController } from "@rakazo/core";
import type { ApiRequestContext } from "./api/api";
import { captureApiRequestContext } from "./api/api";
import { mobileRequestOwner } from "./api-request-owner";

export function createMobileUserDevices(owner = mobileRequestOwner()) {
  let context: Promise<ApiRequestContext> | undefined;
  const controller = new UserDevicesController({
    current: () => mobileRequestOwner() === owner,
    request: async (pathname, init) => {
      if (!controller.current()) throw new Error("Owner changed");
      if (!context) context = captureApiRequestContext();
      const captured = context;
      let request: ApiRequestContext;
      try {
        request = await captured;
      } catch (cause) {
        if (context === captured) context = undefined;
        throw cause;
      }
      if (!controller.current()) throw new Error("Owner changed");
      const origin = userDeviceOrigin(request.apiBase);
      if (!origin) throw new Error("Secure server required");
      const headers = new Headers(request.headers);
      if (!/^Bearer .+$/i.test(headers.get("authorization") ?? ""))
        throw new Error("Sign-in required");
      headers.delete("x-rakazo-space-id");
      headers.set("accept", "application/json");
      headers.set("origin", "rakazo://");
      return fetch(new URL(pathname, origin), { ...init, headers, credentials: "omit" });
    },
  });
  return controller;
}
