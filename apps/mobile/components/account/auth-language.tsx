import { useLingui } from "@lingui/react/macro";
import { APP_LOCALE_LABELS } from "@rakazo/core";
import { UI_LOCALE_FLAGS } from "@rakazo/i18n";
import { bestEffort } from "@rakazo/logging/best-effort";
import { setUiLocale, useUiLocale } from "../../lib/i18n/i18n";
import { UI_LOCALES } from "../../lib/i18n/ui-locale";
import { NativeSymbol } from "../native/native-symbol";
import { MenuPicker } from "../ui/menu-picker";

const languages = UI_LOCALES.map((key) => ({
  key,
  label: `${UI_LOCALE_FLAGS[key]} ${APP_LOCALE_LABELS[key]}`,
}));

export function AuthLanguage({
  disabled,
  showIcon = false,
}: {
  disabled: boolean;
  showIcon?: boolean;
}) {
  const { t } = useLingui();
  const current = useUiLocale();

  return (
    <MenuPicker
      plain
      leading={
        showIcon ? <NativeSymbol ios="globe" android="globe-outline" size={22} /> : undefined
      }
      label={t`Language`}
      choices={languages}
      value={current}
      disabled={disabled}
      onChange={(key) => {
        const locale = UI_LOCALES.find((code) => code === key);
        if (locale && locale !== current)
          void bestEffort("change app language", setUiLocale(locale));
      }}
    />
  );
}
