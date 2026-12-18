import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom

import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { expect, it, vi } from "vitest";
import { createQueryRoot as createRoot } from "../lib/query/query-root.test-support";

const call = vi.hoisted(() => ({ active: false }));
vi.mock("../lib/calls/call-session", () => ({
  useCallSession: () => (call.active ? {} : null),
}));

const voice = vi.hoisted(() => ({
  catalog: vi.fn(),
  credentials: vi.fn(),
  status: vi.fn(),
  voices: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  setVoice: vi.fn(),
  setSpeechModel: vi.fn(),
}));

vi.mock("../lib/query/rpc", () => ({
  selectedSpaceId: () => null,
  rpcForSpace: () => ({ voice }),
  createSpaceRpc: () => ({ voice }),
  rpc: { voice, me: async () => ({ userId: "user", spaceId: "space" }) },
}));
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray) => parts.join("");
  return {
    useLingui: () => ({ t }),
    Trans: ({ children }: { children: ReactNode }) => children,
  };
});
vi.mock("@rakazo/ui-web", async (importOriginal) => {
  const primitives = await importOriginal<typeof import("@rakazo/ui-web")>();
  const Container = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    ...primitives,
    Button: ({
      variant: _variant,
      size: _size,
      ...props
    }: ComponentProps<"button"> & { variant?: string; size?: string }) => <button {...props} />,
    Dialog: Container,
    DialogClose: Container,
    DialogContent: Container,
    DialogTitle: Container,
    Field: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    FieldLabel: ({ children, htmlFor }: { children?: ReactNode; htmlFor?: string }) => (
      <label htmlFor={htmlFor}>{children}</label>
    ),
    Input: (props: ComponentProps<"input">) => <input {...props} />,
    OptionSelect: ({
      options,
      value,
      onValueChange,
      ...props
    }: {
      options: { value: string; label: ReactNode }[];
      value: string;
      onValueChange: (value: string) => void;
      id?: string;
    }) => (
      <select {...props} value={value} onChange={(event) => onValueChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    ),
    NativeSelect: (props: ComponentProps<"select">) => <select {...props} />,
    NativeSelectOption: (props: ComponentProps<"option">) => <option {...props} />,
  };
});

import { VoiceSettingsOverlay } from "./settings/VoiceSettingsOverlay";

const fish = {
  id: "cred-fish",
  provider: "fish-audio",
  hasKey: true,
  isDefault: true,
  voiceId: "voice-1",
  speechModel: "",
  transcribe: true,
};
const eleven = {
  id: "cred-eleven",
  provider: "elevenlabs",
  hasKey: true,
  isDefault: false,
  voiceId: "rachel",
  speechModel: "",
  transcribe: true,
};

const catalog = [
  { id: "fish-audio", name: "Fish Audio", description: "", transcribe: true, languages: true },
  { id: "elevenlabs", name: "ElevenLabs", description: "", transcribe: true },
];
async function mountCatalog() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  for (const mock of Object.values(voice)) mock.mockReset();
  voice.catalog.mockResolvedValue(catalog);
  voice.credentials.mockResolvedValue([fish, eleven]);
  voice.status.mockResolvedValue({
    configured: true,
    ready: true,
    provider: "fish-audio",
    voiceId: fish.voiceId,
  });
  voice.voices.mockResolvedValue([{ id: fish.voiceId, label: "Saved voice" }]);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(<VoiceSettingsOverlay scope="account" embedded onClose={() => undefined} />),
  );
  const select = (label: string) => {
    const field = [...container.querySelectorAll("label")].find(
      (entry) => entry.textContent === label,
    );
    return field
      ? container.querySelector<HTMLSelectElement>(`select[id="${field.htmlFor}"]`)
      : null;
  };
  const change = async (label: string, value: string) => {
    const field = select(label)!;
    await act(async () => {
      field.value = value;
      field.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  const close = async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  };
  return { container, select, change, close };
}

it("filters a capable catalog without saving or hiding its selected voice", async () => {
  const view = await mountCatalog();
  try {
    voice.voices.mockResolvedValue([{ id: "german", label: "German fixture" }]);
    await view.change("Voice language", "de");
    expect(voice.voices.mock.calls.at(-1)?.[0]).toEqual({
      scope: "account",
      provider: "fish-audio",
      language: "de",
    });
    expect(view.select("Voice")?.value).toBe(fish.voiceId);
    expect(view.select("Voice")?.textContent).toContain("German fixture");
    expect(voice.setVoice).not.toHaveBeenCalled();
    expect(voice.setSpeechModel).not.toHaveBeenCalled();
    await view.change("Voice language", "");
    expect(voice.voices.mock.calls.at(-1)?.[0]).toEqual({
      scope: "account",
      provider: "fish-audio",
    });
    await view.change("Provider", "elevenlabs");
    expect(view.select("Voice language")).toBeNull();
    expect(voice.voices.mock.calls.at(-1)?.[0]).toEqual({
      scope: "account",
      provider: "elevenlabs",
    });
  } finally {
    await view.close();
  }
});

it("rolls back a failed filter and retains the previous catalog", async () => {
  const view = await mountCatalog();
  try {
    voice.voices.mockRejectedValueOnce(new Error("catalog unavailable"));
    await view.change("Voice language", "de");
    expect(view.select("Voice language")?.value).toBe("");
    expect(view.select("Voice language")?.disabled).toBe(false);
    expect(view.select("Voice")?.textContent).toContain("Saved voice");
    expect(view.container.textContent).toContain("catalog unavailable");
  } finally {
    await view.close();
  }
});

it("ignores a stale filter result after switching providers", async () => {
  const view = await mountCatalog();
  try {
    let finish!: (voices: { id: string; label: string }[]) => void;
    voice.voices.mockImplementationOnce(() => {
      const pendingResult = deferred<{ id: string; label: string }[]>();
      finish = pendingResult.resolve;
      return pendingResult.promise;
    });
    await view.change("Voice language", "de");
    expect(view.select("Voice language")?.disabled).toBe(true);
    voice.voices.mockResolvedValue([{ id: "current", label: "Current settings voice" }]);
    await view.change("Provider", "elevenlabs");
    await act(async () => finish([{ id: "stale", label: "Stale filtered voice" }]));
    expect(view.container.textContent).toContain("Current settings voice");
    expect(view.container.textContent).not.toContain("Stale filtered voice");
    expect(view.select("Voice language")).toBeNull();
  } finally {
    await view.close();
  }
});

it("does not apply a pending catalog result after unmount", async () => {
  const view = await mountCatalog();
  let finish!: (voices: { id: string; label: string }[]) => void;
  voice.voices.mockImplementationOnce(() => {
    const pendingResult = deferred<{ id: string; label: string }[]>();
    finish = pendingResult.resolve;
    return pendingResult.promise;
  });
  await view.change("Voice language", "de");
  await view.close();
  await act(async () => finish([{ id: "stale", label: "Stale filtered voice" }]));
  expect(voice.setVoice).not.toHaveBeenCalled();
});
