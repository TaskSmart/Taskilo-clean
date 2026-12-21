export type MessageActionSheet = {
  actions: { text: string; onPress: () => void }[];
  title?: string;
  selected?: number;
  colorScheme: "light" | "dark";
};

let current: MessageActionSheet | null = null;
const hosts = new Set<symbol>();
let selecting = false;
const listeners = new Set<() => void>();

function setSheet(sheet: MessageActionSheet | null) {
  current = sheet;
  selecting = false;
  for (const listener of listeners) listener();
}

export const getMessageActionSheet = () => current;

export function subscribeMessageActionSheet(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function mountMessageActionSheetHost() {
  const host = Symbol();
  hosts.add(host);
  return () => {
    hosts.delete(host);
    if (hosts.size === 0) setSheet(null);
  };
}

export function showMessageActionSheet(sheet: MessageActionSheet): boolean {
  if (hosts.size === 0) return false;
  setSheet(sheet);
  return true;
}

/** Account, server and space changes invalidate pending callbacks synchronously. */
export function clearMessageActionSheet() {
  setSheet(null);
}

export function dismissMessageActionSheet(sheet: MessageActionSheet) {
  if (current === sheet) setSheet(null);
}

export async function selectMessageActionSheet(
  sheet: MessageActionSheet,
  index: number,
  hide: () => Promise<void>,
) {
  const action = sheet.actions[index];
  if (current !== sheet || selecting || !action) return;
  selecting = true;
  try {
    await hide();
  } catch {
    dismissMessageActionSheet(sheet);
    return;
  }
  if (current !== sheet) return;
  dismissMessageActionSheet(sheet);
  action.onPress();
}
