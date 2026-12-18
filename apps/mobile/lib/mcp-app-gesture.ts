type Point = { pageX: number; pageY: number };
export function pageTapStart(
  start: Point | null,
  event: Point & { touches?: readonly unknown[] },
): Point | null {
  if (!start || (event.touches && event.touches.length > 1)) return null;
  return Math.hypot(event.pageX - start.pageX, event.pageY - start.pageY) <= 10 ? start : null;
}
export function pageActionAllowed(tappedAt: number | null, now: number): boolean {
  return tappedAt !== null && now >= tappedAt && now - tappedAt <= 1000;
}
export function pageMessage(data: string): unknown {
  if (data.length > 1_000_000) return null;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}
