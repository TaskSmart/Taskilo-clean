/**
 * A typed or pasted barcode as its digits, or null when the text is not one. Printed codes are
 * often copied with spaces or dashes: "4 006381 333931" reads as 4006381333931.
 */
export function coachBarcodeDigits(text: string): string | null {
  if (!/^[\d\s-]+$/.test(text.trim())) return null;
  const digits = text.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 14 ? digits : null;
}

/** Whether two codes name the same product at any printed length, as GTIN-14 does. */
export function coachSameBarcode(a: string, b: string): boolean {
  return a.padStart(14, "0") === b.padStart(14, "0");
}
