import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams } from "expo-router";
import { useSyncExternalStore } from "react";
import { ScrollView } from "react-native";
import { RoutineRunHistory } from "../components/routines/routine-run-history";
import { SettingsGroup, SettingsRow } from "../components/settings/settings-group";
import { mobileRequestOwner, subscribeMobileRequestOwner } from "../lib/api-request-owner";
import { useSideInsets } from "../lib/layout/side-insets";
import { native } from "../lib/native/native";

export default function RoutineRuns() {
  const { t } = useLingui();
  const sideInsets = useSideInsets();
  const { routineId, botName } = useLocalSearchParams<{
    routineId?: string;
    botName?: string;
  }>();
  const owner = useSyncExternalStore(
    subscribeMobileRequestOwner,
    mobileRequestOwner,
    mobileRequestOwner,
  );
  return (
    <ScrollView
      style={[{ flex: 1, backgroundColor: native.groupedPage }, sideInsets]}
      contentContainerStyle={{ padding: 24, gap: 18 }}
      contentInsetAdjustmentBehavior="automatic"
    >
      {routineId ? (
        <RoutineRunHistory
          key={JSON.stringify([owner, routineId])}
          routineId={routineId}
          botName={botName}
        />
      ) : (
        <SettingsGroup>
          <SettingsRow title={t`Routine link is incomplete`} dimmed />
        </SettingsGroup>
      )}
    </ScrollView>
  );
}
