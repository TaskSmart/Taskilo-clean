import { useLingui } from "@lingui/react/macro";
import { coachDate } from "@rakazo/core";
import { useRouter } from "expo-router";
import { useRef } from "react";
import { ActivityIndicator } from "react-native";
import { refreshCoachReads, useLiveStream } from "../../lib/api/roster-signals";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { NativeCoachEditor } from "./coach-native-editor";

/** One saved record opened from elsewhere, such as a report row, in the ordinary editor. */
export function NativeCoachRecord({ botId, id }: { botId: string; id: string }) {
  const { t } = useLingui();
  const router = useRouter();
  const query = useScreenQuery(rpcQuery("coach/entry", { botId, id }));
  // A delete from this editor removes the record first; keep the editor until it closes.
  const shown = useRef(query.data ?? undefined);
  if (query.data) shown.current = query.data;
  const record = shown.current;
  useLiveStream(query.isSuccess);
  useScreenHeader({ title: record ? undefined : t`Edit entry`, action: record ? undefined : null });
  if (!record)
    return query.isPending ? (
      <ActivityIndicator accessibilityLabel={t`Loading…`} />
    ) : (
      <SettingsGroup footer={query.error?.message}>
        <SettingsRow title={query.error ? t`This entry couldn't load.` : t`Entry deleted`} />
      </SettingsGroup>
    );
  return (
    <NativeCoachEditor
      botId={botId}
      draft={{ ...record, date: record.date ?? coachDate() }}
      onClose={() => {
        refreshCoachReads();
        router.back();
      }}
    />
  );
}
