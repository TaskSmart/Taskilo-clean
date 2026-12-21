import { useLingui } from "@lingui/react/macro";
import { UI_LOCALE_FLAGS } from "@rakazo/i18n";
import { Field, FieldLabel, OptionSelect } from "@rakazo/ui-web";
import { useId, useTransition } from "react";
import { getActiveUiLocale, setUiLocale } from "../../lib/locale/i18n";
import { UI_LOCALE_LABELS, UI_LOCALES } from "../../lib/locale/ui-locale";

const languages = UI_LOCALES.map((value) => ({
  value,
  label: UI_LOCALE_LABELS[value],
  icon: (
    <span aria-hidden="true" className="shrink-0 text-body-lg leading-none">
      {UI_LOCALE_FLAGS[value]}
    </span>
  ),
}));

export function AuthLanguage() {
  const { t } = useLingui();
  const id = useId();
  const [changing, changeLanguage] = useTransition();

  return (
    <Field orientation="horizontal" className="mb-5 items-center justify-between">
      <FieldLabel htmlFor={id}>{t`Language`}</FieldLabel>
      <OptionSelect
        id={id}
        size="sm"
        className="w-fit min-w-40"
        value={getActiveUiLocale()}
        options={languages}
        disabled={changing}
        onValueChange={(locale) =>
          changeLanguage(async () => {
            await setUiLocale(locale);
          })
        }
      />
    </Field>
  );
}
