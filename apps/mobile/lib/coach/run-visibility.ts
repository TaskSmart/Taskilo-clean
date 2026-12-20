// A recording can be opened from either the cardio list or the app-wide shortcut.
const listeners = new Set<() => void>();
let screens = 0;
export function showRunScreen() {
  screens++;
  for (const notify of listeners) notify();
  return () => {
    screens--;
    for (const notify of listeners) notify();
  };
}
export function isRunScreenVisible() {
  return screens > 0;
}
export function subscribeRunScreen(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
