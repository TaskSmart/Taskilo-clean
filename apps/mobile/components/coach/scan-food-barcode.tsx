import { useLingui } from "@lingui/react/macro";
import { coachBarcodeDigits } from "@rakazo/core";
import { CodeScanner } from "../native/code-scanner";

export function ScanFoodBarcode({ onCode }: { onCode: (code: string) => void }) {
  const { t } = useLingui();
  return (
    <CodeScanner
      title={t`Scan barcode`}
      types={["ean13", "ean8", "upc_a", "upc_e", "itf14"]}
      fallback={t`Type or paste the barcode, or allow camera access in Settings.`}
      accept={coachBarcodeDigits}
      onCode={onCode}
    />
  );
}
