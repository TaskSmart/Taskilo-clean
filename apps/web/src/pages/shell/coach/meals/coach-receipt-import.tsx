import { useLingui } from "@lingui/react/macro";
import type { RpcOutput } from "@rakazo/contracts";
import { ensureAiDataConsent } from "@rakazo/core";
import { Button, Field, FieldGroup, FieldLabel, Input } from "@rakazo/ui-web";
import { useId, useState } from "react";
import { Notice } from "../../../../components/Notice";
import { promptDataConsent } from "../../../../lib/calls/voice-consent";
import { useSave } from "../../../../lib/query/query";
import { errorText } from "../../../../lib/query/user-error";
import { jpegForEstimate } from "../coach-meal-form";

/** Reads a receipt or shopping photo into a draft trip. The user reviews it before anything is saved. */
export function CoachReceiptImport({
  botId,
  onRead,
  onCancel,
}: {
  botId: string;
  onRead: (read: RpcOutput<"coach/nutrition/readReceipt">) => void;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const [file, setFile] = useState<File>();
  const read = useSave({
    save: async (photo: File, rpc) => {
      const encoded = await jpegForEstimate(photo);
      await ensureAiDataConsent({
        uses: ["model"],
        status: () => rpc.aiConsent.status({ botId, uses: ["model"] }),
        allow: (review) => rpc.aiConsent.allow({ ...review }),
        prompt: promptDataConsent,
      });
      return rpc.coach.nutrition.readReceipt({ botId, photo: encoded });
    },
    onSaved: onRead,
  });
  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor={id}>{t`Receipt photo`}</FieldLabel>
        <Input
          id={id}
          type="file"
          accept="image/*"
          capture="environment"
          disabled={read.pending}
          onChange={(event) => setFile(event.currentTarget.files?.[0])}
        />
      </Field>
      {read.error ? <Notice tone="error">{errorText(read.error)}</Notice> : null}
      <div className="flex gap-2">
        <Button
          type="button"
          disabled={!file || read.pending}
          onClick={() => file && read.run(file)}
        >
          {read.pending ? t`Reading…` : t`Read receipt`}
        </Button>
        <Button type="button" variant="ghost" disabled={read.pending} onClick={onCancel}>
          {t`Cancel`}
        </Button>
      </div>
    </FieldGroup>
  );
}
