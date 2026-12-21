import { deferred } from "@rakazo/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearMessageActionSheet,
  dismissMessageActionSheet,
  getMessageActionSheet,
  mountMessageActionSheetHost,
  selectMessageActionSheet,
  showMessageActionSheet,
  subscribeMessageActionSheet,
} from "./messages/message-action-sheet-store";

afterEach(clearMessageActionSheet);
const sheet = () => ({
  actions: [{ text: "Reply", onPress: vi.fn() }],
  colorScheme: "light" as const,
});

describe("native action-sheet ownership", () => {
  it("falls back without a mounted host and clears callbacks on final unmount", () => {
    const first = sheet();
    expect(showMessageActionSheet(first)).toBe(false);
    const unmount = mountMessageActionSheetHost();
    try {
      expect(showMessageActionSheet(first)).toBe(true);
      expect(getMessageActionSheet()).toBe(first);
    } finally {
      unmount();
    }
    expect(getMessageActionSheet()).toBeNull();
    expect(showMessageActionSheet(first)).toBe(false);
  });

  it("does not let an older host cleanup revoke a replacement host", () => {
    const old = mountMessageActionSheetHost();
    const next = mountMessageActionSheetHost();
    try {
      old();
      old();
      expect(showMessageActionSheet(sheet())).toBe(true);
    } finally {
      next();
    }
    expect(getMessageActionSheet()).toBeNull();
  });

  it("waits for native dismissal and invokes a selected action only once", async () => {
    const unmount = mountMessageActionSheetHost();
    const current = sheet();
    let release!: () => void;
    const hide = vi.fn(() => {
      const pendingResult = deferred<void>();
      release = pendingResult.resolve;
      return pendingResult.promise;
    });
    try {
      showMessageActionSheet(current);
      const selecting = selectMessageActionSheet(current, 0, hide);
      await selectMessageActionSheet(current, 0, hide);
      expect(hide).toHaveBeenCalledOnce();
      expect(current.actions[0]!.onPress).not.toHaveBeenCalled();
      release();
      await selecting;
      await selectMessageActionSheet(current, 0, hide);
      expect(current.actions[0]!.onPress).toHaveBeenCalledOnce();
      expect(getMessageActionSheet()).toBeNull();
    } finally {
      unmount();
    }
  });

  it.each(["replacement", "scope", "unmount"] as const)(
    "drops a pending action after %s",
    async (reason) => {
      const unmount = mountMessageActionSheetHost();
      const current = sheet();
      const replacement = sheet();
      let release!: () => void;
      try {
        showMessageActionSheet(current);
        const selecting = selectMessageActionSheet(current, 0, () => {
          const pendingResult = deferred<void>();
          release = pendingResult.resolve;
          return pendingResult.promise;
        });
        if (reason === "replacement") showMessageActionSheet(replacement);
        else if (reason === "scope") clearMessageActionSheet();
        else unmount();
        release();
        await selecting;
        expect(current.actions[0]!.onPress).not.toHaveBeenCalled();
        if (reason === "replacement") {
          dismissMessageActionSheet(current);
          expect(getMessageActionSheet()).toBe(replacement);
        } else expect(getMessageActionSheet()).toBeNull();
      } finally {
        unmount();
      }
    },
  );

  it("cancels if native dismissal fails and ignores missing actions", async () => {
    const unmount = mountMessageActionSheetHost();
    const current = sheet();
    const hide = vi.fn(async () => {
      throw new Error("synthetic missing native view");
    });
    try {
      showMessageActionSheet(current);
      await selectMessageActionSheet(current, -1, hide);
      await selectMessageActionSheet(current, 9, hide);
      expect(hide).not.toHaveBeenCalled();
      await selectMessageActionSheet(current, 0, hide);
      expect(current.actions[0]!.onPress).not.toHaveBeenCalled();
      expect(getMessageActionSheet()).toBeNull();
    } finally {
      unmount();
    }
  });

  it("unsubscribes listeners", () => {
    const unmount = mountMessageActionSheetHost();
    const changed = vi.fn();
    const unsubscribe = subscribeMessageActionSheet(changed);
    try {
      showMessageActionSheet(sheet());
      expect(changed).toHaveBeenCalledOnce();
      unsubscribe();
      clearMessageActionSheet();
      expect(changed).toHaveBeenCalledOnce();
    } finally {
      unsubscribe();
      unmount();
    }
  });
});
