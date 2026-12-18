import { useLingui } from "@lingui/react/macro";
import type { CoachPlanReview, RpcOutput } from "@rakazo/contracts";
import { Button, Disclosure } from "@rakazo/ui-web";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { useSave } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { CoachTextField } from "./coach-fields";

type Imported = RpcOutput<"coach/training/importProgram">;

/** Reads a pasted program into a plan the owner reviews; nothing is saved until they do. */
export function CoachProgramImport({
  botId,
  onReview,
}: {
  botId: string;
  onReview: (draft: CoachPlanReview) => void;
}) {
  const { t } = useLingui();
  const [text, setText] = useState("");
  const [imported, setImported] = useState<Imported>();
  const read = useSave({
    save: (_, rpc) => rpc.coach.training.importProgram({ botId, text }),
    onSaved: (result: Imported) =>
      result.skipped.length ? setImported(result) : onReview(result.plan),
  });
  return (
    <Disclosure summary={t`Import a program`} contentClassName="grid gap-3 pt-3">
      <CoachTextField
        label={t`Program text`}
        multiline
        maxLength={20_000}
        value={text}
        onChange={(next) => {
          setText(next);
          setImported(undefined);
        }}
      />
      {imported ? (
        <Notice tone="warning">
          <p>{t`These lines were left out:`}</p>
          <ul className="list-disc ps-5">
            {imported.skipped.map((line, index) => (
              <li key={`${index}:${line}`}>{line}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {read.error ? <Notice tone="error">{errorText(read.error)}</Notice> : null}
      <div className="flex justify-end">
        {imported ? (
          <Button type="button" onClick={() => onReview(imported.plan)}>{t`Review plan`}</Button>
        ) : (
          <Button
            type="button"
            variant="secondary"
            disabled={!text.trim() || read.pending}
            onClick={() => read.run()}
          >
            {read.pending ? t`Reading…` : t`Read program`}
          </Button>
        )}
      </div>
    </Disclosure>
  );
}
