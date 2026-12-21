import type { DesktopDeviceAccessState } from "@rakazo/contracts";
import { userDeviceOrigin } from "@rakazo/contracts";
import type { IpcMainInvokeEvent } from "electron";
import type { AppTarget } from "./main/windows/app-frame.js";
import { fromAppFrame } from "./main/windows/app-frame.js";
import type { UserDeviceAccess } from "./user-device-access.js";
import type { createDeviceSessionMonitor } from "./user-device-session.js";

type Binding = {
  target: AppTarget;
  access: UserDeviceAccess;
  monitor: ReturnType<typeof createDeviceSessionMonitor>;
};
type Event = Pick<IpcMainInvokeEvent, "sender" | "senderFrame">;
const unavailable = (): DesktopDeviceAccessState => ({
  available: false,
  deviceId: null,
  allowed: false,
  message: "unsupported",
});

export function createDeviceAccessHandlers(current: () => Binding | null) {
  function trusted(event: Event) {
    const binding = current();
    if (!binding || !fromAppFrame(binding.target, event)) return null;
    return userDeviceOrigin(new URL(binding.target.url).origin) ? binding : null;
  }
  return {
    async state(event: Event) {
      const binding = trusted(event);
      if (!binding) return unavailable();
      await binding.monitor.refresh();
      return trusted(event) === binding ? binding.access.state() : unavailable();
    },
    async setAllowed(event: Event, value: unknown) {
      const binding = trusted(event);
      if (!binding || typeof value !== "boolean") return unavailable();
      // Disable acts on the current context immediately; never retarget a delayed click.
      if (!value) return binding.access.setAllowed(false);
      if (!(await binding.monitor.refresh()) || trusted(event) !== binding) return unavailable();
      return binding.access.setAllowed(true);
    },
    async sessionChanged(event: Event) {
      const binding = trusted(event);
      if (binding) await binding.monitor.changed();
    },
  };
}
