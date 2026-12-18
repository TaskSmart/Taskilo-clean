import { describe, expect, it } from "vitest";
import { coachBarcodeDigits, coachSameBarcode } from "./food-barcode.js";

describe("coachBarcodeDigits", () => {
  it("reads a pasted code with spaces or dashes as its digits", () => {
    expect(coachBarcodeDigits(" 4 006381-333931 ")).toBe("4006381333931");
  });

  it("refuses a name or a code of the wrong length", () => {
    expect(coachBarcodeDigits("Oat milk 2")).toBeNull();
    expect(coachBarcodeDigits("1234567")).toBeNull();
    expect(coachBarcodeDigits("123456789012345")).toBeNull();
  });
});

describe("coachSameBarcode", () => {
  it("matches a UPC-A code to the same product's EAN-13 code", () => {
    expect(coachSameBarcode("036000291452", "0036000291452")).toBe(true);
    expect(coachSameBarcode("036000291452", "0036000291453")).toBe(false);
  });
});
