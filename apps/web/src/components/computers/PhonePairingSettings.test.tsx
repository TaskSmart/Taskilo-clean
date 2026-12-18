// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://desktop.example.test/"}
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import type { DesktopPhoneAccessState, RakazoDesktop } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { QueryClient } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryRoot as createRoot } from "../../lib/query/query-root.test-support";
import { spaceChanged } from "../../lib/query/space-changes";
import { PhonePairingSettings } from "./PhonePairingSettings";

const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const copyText = vi.hoisted(() => vi.fn(async () => true));

let currentToggleChange: ((next: string[]) => void) | undefined;

vi.mock("@rakazo/ui-web", () => ({
  SectionHeading: ({ children }: { children?: ReactNode }) => <h3>{children}</h3>,
  toast: { success: toastSuccess, error: toastError },
  useCopyText: () => [false, copyText],
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => <button {...props} />,
  Input: ({ size: _size, ...props }: Omit<ComponentProps<"input">, "size"> & { size?: string }) => (
    <input {...props} />
  ),
  FieldError: ({ children }: { children?: ReactNode }) => <p role="alert">{children}</p>,
  ToggleGroup: ({
    children,
    value,
    onValueChange,
    "aria-label": ariaLabel,
  }: {
    children?: ReactNode;
    value?: string[];
    onValueChange?: (next: string[]) => void;
    "aria-label"?: string;
  }) => {
    currentToggleChange = onValueChange;
    return (
      <fieldset aria-label={ariaLabel} data-value={value?.[0] ?? ""}>
        {children}
      </fieldset>
    );
  },
  ToggleGroupItem: ({
    value,
    children,
    disabled,
  }: {
    value: string;
    children?: ReactNode;
    disabled?: boolean;
  }) => (
    <button
      type="button"
      data-toggle-value={value}
      disabled={disabled}
      onClick={() => currentToggleChange?.([value])}
    >
      {children}
    </button>
  ),
  Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogContent: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
  DialogFooter: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

const fetchAuthCapabilities = vi.hoisted(() => vi.fn());
vi.mock("../../lib/auth/auth-capabilities", () => ({ fetchAuthCapabilities }));

const listPairedPhones = vi.hoisted(() => vi.fn());
const createPhonePairingCode = vi.hoisted(() => vi.fn());
const revokePairedPhone = vi.hoisted(() => vi.fn());
const revokeAllPairedPhones = vi.hoisted(() => vi.fn());

vi.mock("../../lib/auth/phone-pairing", () => ({
  listPairedPhones,
  createPhonePairingCode,
  revokePairedPhone,
  revokeAllPairedPhones,
}));

function setDesktop(phoneAccess: RakazoDesktop["phoneAccess"]) {
  (window as { rakazoDesktop?: Partial<RakazoDesktop> }).rakazoDesktop = phoneAccess
    ? { phoneAccess }
    : undefined;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("PhonePairingSettings", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let queryClient: QueryClient;

  beforeEach(() => {
    i18n.load("en", {});
    i18n.activate("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    root = createRoot(container, queryClient);
    fetchAuthCapabilities.mockReset().mockResolvedValue({ phonePairing: false });
    copyText.mockClear();
    toastSuccess.mockReset();
    toastError.mockReset();
    listPairedPhones.mockReset().mockResolvedValue([]);
    createPhonePairingCode.mockReset();
    revokePairedPhone.mockReset().mockResolvedValue(undefined);
    revokeAllPairedPhones.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    setDesktop(undefined);
  });

  async function renderSettings() {
    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <PhonePairingSettings accountName="Taylor" />
        </I18nProvider>,
      );
    });
    await act(flush);
  }

  async function press(label: string) {
    const button = [...container.querySelectorAll("button")].find(
      (btn) => btn.textContent === label,
    );
    expect(button).toBeDefined();
    await act(async () => button!.click());
    await act(flush);
  }

  it("removes the pairing link and QR when the server's code expires", async () => {
    fetchAuthCapabilities.mockResolvedValue({ phonePairing: true });
    await renderSettings();
    vi.useFakeTimers();
    try {
      createPhonePairingCode.mockResolvedValue({
        code: "c".repeat(43),
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      });
      const pair = [...container.querySelectorAll("button")].find(
        (btn) => btn.textContent === "Connect a phone",
      );
      await act(async () => pair!.click());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(299_999);
      });
      expect(container.querySelector("[role='dialog']")).not.toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(container.querySelector("[role='dialog']")).toBeNull();
      expect(container.textContent).not.toContain("Copy link");
    } finally {
      vi.useRealTimers();
    }
  });

  it("replaces only the scanned QR with the linked phone name and closes automatically", async () => {
    fetchAuthCapabilities.mockResolvedValue({ phonePairing: true });
    createPhonePairingCode.mockResolvedValue({
      code: "x".repeat(43),
      pairingId: "active",
      expiresAt: new Date(Date.now() + 300000).toISOString(),
    });
    await renderSettings();
    await press("Connect a phone");
    const phone = {
      sessionId: "one",
      deviceName: "Work phone",
      createdAt: new Date().toISOString(),
    };
    listPairedPhones.mockResolvedValue([{ ...phone, pairingId: "unrelated" }]);
    await act(async () => spaceChanged("preferences", queryClient));
    await act(flush);
    expect(listPairedPhones).toHaveBeenCalledWith("active");
    expect(container.textContent).toContain("Copy link");
    vi.useFakeTimers();
    try {
      listPairedPhones.mockResolvedValue([{ ...phone, pairingId: "active" }]);
      await act(async () => {
        await spaceChanged("preferences", queryClient);
        await vi.advanceTimersByTimeAsync(10);
      });
      const dialog = container.querySelector("[role=dialog]");
      expect(dialog?.textContent).toContain("Connection established");
      expect(dialog?.textContent).toContain("Work phone");
      expect(dialog?.textContent).not.toContain("Copy link");
      expect(dialog?.querySelector("svg[aria-label='Phone pairing QR code']")).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(container.querySelector("[role=dialog]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("identifies a generic phone by its account name without changing a custom label", async () => {
    fetchAuthCapabilities.mockResolvedValue({ phonePairing: true });
    const createdAt = new Date().toISOString();
    listPairedPhones.mockResolvedValue([
      { sessionId: "one", deviceName: "iPhone", createdAt },
      { sessionId: "two", deviceName: "Work phone", createdAt },
    ]);
    await renderSettings();
    await vi.waitFor(async () => {
      await act(flush);
      expect(container.querySelector('[aria-label="Disconnect iPhone (Taylor)"]')).toBeTruthy();
    });
    expect(container.querySelector('[aria-label="Disconnect Work phone"]')).toBeTruthy();
  });

  it("stays hidden when the server has not enabled phone pairing", async () => {
    setDesktop({ state: async () => null, update: async () => null });
    await renderSettings();
    expect(container.querySelector("[data-testid='phone-pairing-settings']")).toBeNull();
  });

  it("pairs through an opted-in HTTPS server without changing the computer network", async () => {
    const update = vi.fn();
    setDesktop({ state: async () => null, update });
    fetchAuthCapabilities.mockResolvedValue({ phonePairing: true });
    const code = "b".repeat(43);
    createPhonePairingCode.mockResolvedValue({
      code,
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    });
    await renderSettings();
    expect(container.querySelector("[data-toggle-value]")).toBeNull();
    await press("Connect a phone");
    expect(container.querySelector("svg[aria-label='Phone pairing QR code']")).not.toBeNull();
    await press("Copy link");
    expect(copyText).toHaveBeenCalledWith(
      `taskilo://pair?server=https%3A%2F%2Fdesktop.example.test&code=${code}`,
    );
    listPairedPhones.mockResolvedValue([
      {
        sessionId: "new",
        deviceName: "New phone",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        ipAddress: null,
      },
    ]);
    await press("Done");
    expect(container.textContent).toContain("New phone");
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps the main action on HTTPS even when development HTTP is already active", async () => {
    const update = vi.fn();
    const lanOrigin = "http://192.168.1.25:45173";
    setDesktop({
      state: async () => ({
        mode: "lan",
        lanOrigin,
        reachableOrigin: lanOrigin,
        httpsOrigin: null,
        localPort: 45173,
      }),
      update,
    });
    await renderSettings();
    await press("Connect a phone");
    expect(container.querySelector('input[aria-label="HTTPS server address"]')).not.toBeNull();
    expect(container.textContent).toContain("HTTP access stays on");
    expect(update).not.toHaveBeenCalled();
    expect(createPhonePairingCode).not.toHaveBeenCalled();
  });

  it("does not issue a code if enabling local phone access fails", async () => {
    const update = vi.fn().mockResolvedValue(null);
    setDesktop({
      state: async () => ({
        mode: "off",
        reachableOrigin: null,
        lanOrigin: "http://192.168.1.25:45173",
        httpsOrigin: null,
        localPort: 45173,
      }),
      update,
    });
    await renderSettings();
    await press("Connect a phone");
    await press("Dev HTTP");
    await press("Show test QR code");
    expect(toastError).toHaveBeenCalledWith("Could not update phone access");
    expect(createPhonePairingCode).not.toHaveBeenCalled();
  });

  it("detects Wi-Fi on retry without enabling access or requiring a new pairing attempt", async () => {
    let lanOrigin: string | null = null;
    const update = vi.fn();
    setDesktop({
      state: async () => ({
        mode: "off",
        reachableOrigin: null,
        lanOrigin,
        httpsOrigin: null,
        localPort: 45173,
      }),
      update,
    });
    await renderSettings();
    await press("Connect a phone");
    await press("Dev HTTP");
    lanOrigin = "http://192.168.1.25:45173";
    await press("Retry");
    await vi.waitFor(() => expect(container.textContent).toContain("Show test QR code"));
    expect(update).not.toHaveBeenCalled();
    expect(createPhonePairingCode).not.toHaveBeenCalled();
  });

  it("shows the QR for an approved HTTPS address without requiring a LAN address", async () => {
    const initial: DesktopPhoneAccessState = {
      mode: "off",
      reachableOrigin: null,
      lanOrigin: null,
      httpsOrigin: null,
      localPort: 45173,
    };
    const origin = "https://home.example.test";
    const update = vi.fn().mockResolvedValue({
      ...initial,
      mode: "https",
      httpsOrigin: origin,
      reachableOrigin: origin,
    });
    setDesktop({ state: async () => initial, update });
    createPhonePairingCode.mockResolvedValue({
      code: "d".repeat(43),
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    });
    await renderSettings();
    await press("Connect a phone");
    expect(container.textContent).not.toContain("Show test QR code");
    expect(container.querySelector("input")).not.toBeNull();
    expect(update).not.toHaveBeenCalled();
    const field = container.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        field,
        origin,
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Save and show QR code");
    expect(update).toHaveBeenCalledWith({ mode: "https", origin });
    expect(container.querySelector("svg[aria-label='Phone pairing QR code']")).not.toBeNull();
    expect(container.querySelector("[role='dialog']")?.textContent).toContain(origin);
  });

  it("enables LAN access, opens a pairing QR dialog, and revokes paired phones", async () => {
    let current: DesktopPhoneAccessState = {
      mode: "off",
      reachableOrigin: null,
      lanOrigin: "http://192.168.1.25:45173",
      httpsOrigin: null,
      localPort: 45173,
    };
    const update = vi.fn(async (config) => {
      current =
        config.mode === "lan"
          ? { ...current, mode: "lan", reachableOrigin: current.lanOrigin }
          : config.mode === "https"
            ? {
                ...current,
                mode: "https",
                httpsOrigin: config.origin,
                reachableOrigin: config.origin,
              }
            : { ...current, mode: "off", reachableOrigin: null };
      return current;
    });
    setDesktop({ state: async () => current, update });
    listPairedPhones.mockResolvedValue([
      {
        sessionId: "sess-1",
        deviceName: "iPhone 16",
        createdAt: "2026-12-08T10:00:00.000Z",
        updatedAt: "2026-12-08T10:00:00.000Z",
        ipAddress: "192.168.1.88",
      },
    ]);
    createPhonePairingCode.mockResolvedValue({
      code: "a".repeat(43),
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    });

    await renderSettings();

    // A private server requires deliberate setup before issuing a code.
    expect(container.querySelector("[data-toggle-value]")).toBeNull();
    await press("Connect a phone");
    expect(update).not.toHaveBeenCalled();
    expect(createPhonePairingCode).not.toHaveBeenCalled();

    expect(container.querySelector("input")).not.toBeNull();
    await press("Dev HTTP");
    await press("Show test QR code");
    expect(update).toHaveBeenCalledWith({ mode: "lan" });
    expect(createPhonePairingCode).toHaveBeenCalledTimes(1);
    expect(container.querySelector("[role='dialog']")).not.toBeNull();
    expect(container.querySelector("svg[aria-label='Phone pairing QR code']")).not.toBeNull();

    await press("Copy link");
    expect(copyText).toHaveBeenCalledWith(
      `taskilo://pair?server=http%3A%2F%2F192.168.1.25%3A45173&code=${"a".repeat(43)}`,
    );
    await press("Done");
    await press("Connection settings");

    // Revoke paired phone.
    const revokeBtn = container.querySelector(
      "button[aria-label='Disconnect iPhone 16']",
    ) as HTMLButtonElement;
    await act(async () => {
      revokeBtn.click();
    });
    await act(async () => {
      await flush();
    });
    expect(revokePairedPhone).toHaveBeenCalledWith("sess-1");

    // Turning access off revokes all paired phones and resets to loopback-only.
    const offButton = container.querySelector("[data-toggle-value='off']") as HTMLButtonElement;
    await act(async () => {
      offButton.click();
    });
    await act(async () => {
      await flush();
    });
    expect(revokeAllPairedPhones).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenLastCalledWith({ mode: "off" });
  });
});
