import type { IpcMainInvokeEvent, WebContents } from "electron";

export type AppTarget = { webContents: WebContents; url: string };

/** The app window's own page: never a subframe, another window, or another origin. */
export function fromAppFrame(
  target: AppTarget | null,
  event: Pick<IpcMainInvokeEvent, "sender" | "senderFrame">,
): boolean {
  try {
    if (
      !target ||
      target.webContents.isDestroyed() ||
      event.sender !== target.webContents ||
      event.senderFrame !== event.sender.mainFrame ||
      !event.senderFrame
    )
      return false;
    const origin = new URL(target.url).origin;
    return origin !== "null" && new URL(event.senderFrame.url).origin === origin;
  } catch {
    return false;
  }
}

/** Only the exact local document in its own main frame may use setup capabilities. */
export function fromLocalFrame(
  target: AppTarget | null,
  event: Pick<IpcMainInvokeEvent, "sender" | "senderFrame">,
): boolean {
  try {
    if (
      !target ||
      target.webContents.isDestroyed() ||
      event.sender !== target.webContents ||
      !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame
    )
      return false;
    const expected = new URL(target.url);
    const actual = new URL(event.senderFrame.url);
    expected.hash = "";
    actual.hash = "";
    return (
      expected.protocol === "file:" && actual.protocol === "file:" && expected.href === actual.href
    );
  } catch {
    return false;
  }
}
