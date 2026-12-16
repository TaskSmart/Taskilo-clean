import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeModelPicker,
  modelPickerRequest,
  openModelPicker,
  selectPickerModel,
} from "./models/model-picker-selection";

const context = vi.hoisted(() => ({ owner: "account:server:space:1" }));
vi.mock("./api-request-owner", () => ({ mobileRequestOwner: () => context.owner }));
const choices = [
  { key: "", label: "Space default" },
  { key: "openai::model::connection-a", label: "Model (Work)" },
  { key: "openai::model::connection-b", label: "Model (Personal)" },
];
function request(onSelect = vi.fn()) {
  return { title: "Model", choices, selectedKey: choices[1]!.key, onSelect };
}
let ownerGeneration = 0;
beforeEach(() => {
  context.owner = `context:${++ownerGeneration}`;
});
afterEach(() => {
  vi.useRealTimers();
});
describe("scoped model picker callbacks", () => {
  it("retains exact connection keys and consumes the callback once", () => {
    const entry = request();
    const id = openModelPicker(entry);
    expect(modelPickerRequest(id)).toBe(entry);
    expect(selectPickerModel(id, choices[2]!.key)).toBe(true);
    expect(entry.onSelect).toHaveBeenCalledExactlyOnceWith(choices[2]);
    expect(selectPickerModel(id, choices[1]!.key)).toBe(false);
  });
  it("accepts the empty default key and rejects arbitrary keys without consuming the request", () => {
    const entry = request();
    const id = openModelPicker(entry);
    expect(selectPickerModel(id, "not-offered")).toBe(false);
    expect(selectPickerModel(id, "")).toBe(true);
    expect(entry.onSelect).toHaveBeenCalledExactlyOnceWith(choices[0]);
  });
  it.each(["server-generation:2", "login-generation:2", "space-generation:2"])(
    "rejects callbacks after %s",
    (owner) => {
      const entry = request();
      const id = openModelPicker(entry);
      context.owner = owner;
      expect(selectPickerModel(id, "")).toBe(false);
      expect(entry.onSelect).not.toHaveBeenCalled();
    },
  );
  it("expires requests even without another picker opening", () => {
    vi.useFakeTimers();
    const entry = request();
    const id = openModelPicker(entry);
    vi.advanceTimersByTime(15 * 60_000);
    expect(selectPickerModel(id, "")).toBe(false);
    expect(entry.onSelect).not.toHaveBeenCalled();
  });
  it("bounds abandoned requests and closes a dismissed picker", () => {
    const first = openModelPicker(request());
    let last = first;
    for (let i = 0; i < 32; i++) last = openModelPicker(request());
    expect(modelPickerRequest(first)).toBeUndefined();
    expect(modelPickerRequest(last)).toBeDefined();
    closeModelPicker(last);
    expect(selectPickerModel(last, "")).toBe(false);
  });
  it("consumes a request before a failing callback can be repeated", () => {
    const entry = request(
      vi.fn(() => {
        throw new Error("callback failure");
      }),
    );
    const id = openModelPicker(entry);
    expect(() => selectPickerModel(id, "")).toThrow("callback failure");
    expect(selectPickerModel(id, "")).toBe(false);
    expect(entry.onSelect).toHaveBeenCalledTimes(1);
  });
});
