/** Bounded BCP-47 tags only; the value is an argument to the speech helper. */
export function isLanguageTag(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 35 &&
    /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(value)
  );
}
