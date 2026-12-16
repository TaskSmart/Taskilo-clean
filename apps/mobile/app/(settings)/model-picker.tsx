import { useLingui } from "@lingui/react/macro";

import { useLocalSearchParams, useRouter } from "expo-router";

import { useEffect, useSyncExternalStore } from "react";

import { ModelPickerList } from "../../components/models/model-picker-list";
import { SettingsFooter } from "../../components/settings/settings-group";
import { mobileRequestOwner, subscribeMobileRequestOwner } from "../../lib/api-request-owner";

import {
  closeModelPicker,
  modelPickerRequest,
  selectPickerModel,
} from "../../lib/models/model-picker-selection";

import { useScreenHeader } from "../../lib/navigation/screen-header";

export default function SettingsModelPickerScreen() {
  const { requestId = "" } = useLocalSearchParams<{
    requestId?: string;
  }>();
  const router = useRouter();
  const { t } = useLingui();
  useSyncExternalStore(subscribeMobileRequestOwner, mobileRequestOwner, mobileRequestOwner);
  const request = modelPickerRequest(requestId);
  useEffect(() => () => closeModelPicker(requestId), [requestId]);
  useScreenHeader({ title: request?.title ?? t`Model` });
  return (
    <ModelPickerList
      choices={request?.choices ?? []}
      connectChoices={request?.connectChoices}
      selectedKey={request?.selectedKey ?? ""}
      providerLabel={request?.providerLabel}
      header={
        request?.connectionNotice ? (
          <SettingsFooter>{request.connectionNotice}</SettingsFooter>
        ) : undefined
      }
      emptyMessage={request?.emptyMessage}
      error={request ? null : t`Could not load model settings`}
      onSelect={(choice) => {
        const next = selectPickerModel(requestId, choice.key);
        if (next === true) router.back();
        else if (next) router.replace(next);
      }}
    />
  );
}
