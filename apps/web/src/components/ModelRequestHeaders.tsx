import { Trans, useLingui } from "@lingui/react/macro";
import type { ModelHeaderRow } from "@rakazo/contracts";
import { Button, Input } from "@rakazo/ui-web";

export function ModelRequestHeaders({
  rows,
  savedNames = [],
  onChange,
  disabled,
}: {
  rows: ModelHeaderRow[] | null;
  savedNames?: string[];
  onChange: (rows: ModelHeaderRow[]) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  return (
    <fieldset className="mt-4" disabled={disabled}>
      <legend>
        <Trans>Custom headers</Trans>
      </legend>
      {rows === null && savedNames.length > 0 ? (
        <p className="mt-2">{savedNames.join(", ")}</p>
      ) : null}
      {rows?.map((row, index) => (
        <div key={index} className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            className="min-w-0"
            aria-label={t`Header name`}
            autoComplete="off"
            spellCheck={false}
            value={row.name}
            onChange={(event) =>
              onChange(
                rows.map((item, position) =>
                  position === index ? { ...item, name: event.target.value } : item,
                ),
              )
            }
          />
          <Input
            className="min-w-0"
            aria-label={t`Header value`}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={row.value}
            onChange={(event) =>
              onChange(
                rows.map((item, position) =>
                  position === index ? { ...item, value: event.target.value } : item,
                ),
              )
            }
          />
          <Button
            type="button"
            variant="ghost"
            onClick={() => onChange(rows.filter((_, position) => position !== index))}
          >
            <Trans>Remove header</Trans>
          </Button>
        </div>
      ))}
      <Button
        className="mt-2"
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled || (rows?.length ?? 0) >= 8}
        onClick={() =>
          onChange(
            rows === null && savedNames.length
              ? savedNames.map((name) => ({ name, value: "" }))
              : [...(rows ?? []), { name: "", value: "" }],
          )
        }
      >
        {rows === null && savedNames.length ? (
          <Trans>Replace headers</Trans>
        ) : (
          <Trans>Add header</Trans>
        )}
      </Button>
    </fieldset>
  );
}
