import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
// @vitest-environment jsdom

import type { Me, ModelCatalogEntry, ModelCredential, ModelRoleView } from "@rakazo/contracts";
import { modelRoleChoiceKey } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  load: vi.fn(),
  save: vi.fn(),
  scope: vi.fn(),
  me: vi.fn(),
  capture: vi.fn(),
  selected: "space-one",
  t: (text: string) => text,
}));
vi.mock("./api/api", () => ({
  currentApiBase: () => "https://fixture.invalid",
  captureApiRequestContext: api.capture,
  rpc: (procedure: string, input: unknown) =>
    procedure === "me"
      ? api.me(input)
      : procedure === "models/settings"
        ? api.scope(input)
        : procedure === "models/role"
          ? api.load(input)
          : api.save(input),
}));
vi.mock("./i18n/i18n", () => ({ useI18n: () => ({ t: api.t }) }));
vi.mock("../components/ui/menu-picker", () => ({
  MenuPicker: ({
    label,
    value,
    choices,
    disabled,
    onChange,
  }: {
    label: string;
    value: string;
    choices: Array<{ key: string; label: string }>;
    disabled?: boolean;
    onChange: (value: string) => void;
  }) => (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    >
      {choices.map((row) => (
        <option key={row.key} value={row.key}>
          {row.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("../components/settings/settings-group", () => ({
  SettingsGroup: ({ children, footer }: { children: ReactNode; footer?: string }) => (
    <section>
      {children}
      {footer}
    </section>
  ),
  SettingsRow: ({
    title,
    onPress,
    disabled,
  }: {
    title: string;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" onClick={onPress} disabled={disabled}>
      {title}
    </button>
  ),
}));

import { ApprovalModelSettings } from "../components/approval-model-settings";
import type { MobileMe } from "./api/api";

const me = { userId: "user-one", spaceId: "space-one" } as Me;
const catalog = [
  {
    provider: "openai-compatible",
    id: "alpha",
    label: "Alpha",
    reasoning: true,
    thinkingLevels: ["low", "high"],
  },
  { provider: "openai-compatible", id: "beta", label: "Beta" },
] as ModelCatalogEntry[];
const credentials = ["First", "Second"].map((label, index) => ({
  id: `connection-${index}`,
  provider: "openai-compatible",
  label,
  modelId: "alpha",
  enabledModelIds: ["alpha", "beta"],
})) as ModelCredential[];
const primary = {
  provider: "openai-compatible",
  modelId: "alpha",
  credentialId: "connection-1",
  thinkingLevel: null,
};
let settings: ModelRoleView;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
function selector(label: string) {
  const element = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
  expect(element).toBeTruthy();
  return element!;
}
async function choose(label: string, value: string) {
  await act(async () => {
    const select = selector(label);
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function mount() {
  await act(async () =>
    root.render(
      <ApprovalModelSettings me={me as MobileMe} catalog={catalog} credentials={credentials} />,
    ),
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  settings = { primary: null, backups: [] };
  api.selected = me.spaceId;
  api.scope.mockResolvedValue({ spaceOverride: false });
  api.capture.mockResolvedValue({
    apiBase: "https://fixture.invalid",
    headers: { "x-rakazo-space-id": me.spaceId },
  });
  api.me.mockResolvedValue(me);
  api.load.mockImplementation(async () => settings);
  api.save.mockImplementation(async (input) => {
    settings = {
      ...settings,
      ...(input.primary !== undefined ? { primary: input.primary } : {}),
      ...(input.backups !== undefined ? { backups: input.backups } : {}),
    };
    return settings;
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
it("uses exact named connections, thinking and ordered fallbacks in the loaded copy", async () => {
  await mount();
  expect(selector("Approval model").textContent).toMatch(/Alpha \([^)]*Second\)/);
  await choose("Approval model", modelRoleChoiceKey(primary));
  expect(api.save).toHaveBeenLastCalledWith(
    expect.objectContaining({
      role: "approval",
      expectedUserId: me.userId,
      scope: "account",
      primary,
    }),
  );
  await choose("Reasoning effort", "high");
  expect(settings.primary?.thinkingLevel).toBe("high");
  const fallback = { provider: "openai-compatible", modelId: "beta", credentialId: "connection-0" };
  await choose("Add approval fallback", modelRoleChoiceKey(fallback));
  expect(settings.backups).toEqual([fallback]);
  api.scope.mockResolvedValue({ spaceOverride: true });
  await choose("Approval model", "");
  expect(api.save).toHaveBeenLastCalledWith(
    expect.objectContaining({ scope: "account", primary: null }),
  );
  expect(settings.backups).toEqual([fallback]);
});
it("disables stale loads and rolls back a rejected write", async () => {
  api.load.mockRejectedValueOnce(new Error("load failed"));
  await mount();
  expect(selector("Approval model").disabled).toBe(true);
  expect(host.textContent).toContain("load failed");
  await act(async () => {
    [...host.querySelectorAll("button")].find((button) => button.textContent === "Retry")!.click();
  });
  expect(selector("Approval model").disabled).toBe(false);
  api.save.mockRejectedValueOnce(new Error("save failed"));
  await choose("Approval model", modelRoleChoiceKey(primary));
  expect(selector("Approval model").value).toBe("");
  expect(host.textContent).toContain("save failed");
});
it("does not enable editing before its role is loaded", async () => {
  let resolve!: (value: ModelRoleView) => void;
  const resolveGate = deferred<ModelRoleView>();
  resolve = resolveGate.resolve;
  api.load.mockReturnValueOnce(resolveGate.promise);
  await mount();
  expect(selector("Approval model").disabled).toBe(true);
  await act(async () => resolve({ primary, backups: [] }));
  expect(selector("Approval model").disabled).toBe(false);
});
