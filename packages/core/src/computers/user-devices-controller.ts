import type { UserDeviceSummary } from "@rakazo/contracts";
import { USER_DEVICE_PATH, UserDeviceListSchema, UserDeviceSummarySchema } from "@rakazo/contracts";
import { deadlineSignal } from "../primitives/async.js";

import { cancelResponseBody, readBoundedJsonResponse } from "../primitives/http-response.js";

export type UserDevicesSnapshot = {
  devices: UserDeviceSummary[];
  loaded: boolean;
  pending: boolean;
  reload: boolean;
  error: "load_failed" | "remove_failed" | null;
};

/** Account-wide settings requests keep one captured server and sign-in. */
export class UserDevicesController {
  private readonly abort = new AbortController();
  private readonly listeners = new Set<() => void>();
  private snapshot: UserDevicesSnapshot = {
    devices: [],
    loaded: false,
    pending: false,
    reload: false,
    error: null,
  };
  constructor(
    private readonly options: {
      current(): boolean;
      request(path: string, init: RequestInit): Promise<Response>;
      onRemoved?(deviceId: string): Promise<void>;
    },
  ) {}
  current = () => !this.abort.signal.aborted && this.options.current();
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  dispose() {
    this.abort.abort();
    this.listeners.clear();
  }
  private update(patch: Partial<UserDevicesSnapshot>) {
    if (!this.current()) return;
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }
  private async request(path: string, method: "GET" | "DELETE") {
    if (!this.current()) throw new Error("Owner changed");
    const signal = deadlineSignal(15_000, this.abort.signal);
    const response = await this.options.request(path, {
      method,
      redirect: "error",
      cache: "no-store",
      signal,
    });
    if (!this.current()) {
      cancelResponseBody(response);
      throw new Error("Owner changed");
    }
    return { response, signal };
  }
  private async refresh() {
    const { response, signal } = await this.request(USER_DEVICE_PATH, "GET");
    if (!response.ok) {
      cancelResponseBody(response);
      throw new Error("Unavailable");
    }
    const result = UserDeviceListSchema.parse(
      await readBoundedJsonResponse<unknown>(response, 16_384, signal),
    );
    if (new Set(result.devices.map((device) => device.deviceId)).size !== result.devices.length)
      throw new Error("Invalid response");
    this.update({ devices: result.devices, loaded: true, reload: false });
  }
  async load() {
    if (!this.current() || this.snapshot.pending) return;
    this.update({ pending: true, error: null });
    try {
      await this.refresh();
    } catch {
      this.update({ error: "load_failed", reload: true });
    } finally {
      this.update({ pending: false });
    }
  }
  async remove(rawId: string): Promise<boolean> {
    if (!this.current() || this.snapshot.pending || !this.snapshot.loaded || this.snapshot.reload)
      return false;
    const id = UserDeviceSummarySchema.shape.deviceId.safeParse(rawId);
    if (!id.success || !this.snapshot.devices.some((device) => device.deviceId === id.data))
      return false;
    this.update({ pending: true, error: null });
    let committed = false;
    try {
      const { response } = await this.request(
        `${USER_DEVICE_PATH}/${encodeURIComponent(id.data)}`,
        "DELETE",
      );
      cancelResponseBody(response);
      if (response.status !== 204) throw new Error("Unavailable");
      committed = true;
      if (!this.current()) return false;
      await this.options.onRemoved?.(id.data);
      if (!this.current()) return false;
      await this.refresh();
    } catch {
      this.update({ error: committed ? "load_failed" : "remove_failed", reload: true });
    } finally {
      this.update({ pending: false });
    }
    return committed && this.current();
  }
}
