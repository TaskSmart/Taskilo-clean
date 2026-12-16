import { passkeyOfferDismissedKey, shouldOfferPasskey } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import * as SecureStore from "expo-secure-store";
import { Alert } from "react-native";
import { authHeaders, beginMobileAuthentication, fetchMobileJson } from "./api/api";
import { passwordResetCapabilities } from "./auth/api-auth";
import { addPasskey, listPasskeys, passkeysAvailable } from "./auth/passkey";
import { t } from "./i18n/i18n";

const offered = new Set<string>();
type OfferSession = { user: { id: string; createdAt: string }; session: { createdAt: string } };

/** Native offer is pinned to the original account, server and session, including alert callbacks. */
export async function offerPasskeyOnce(userId: string, isActive: () => boolean): Promise<void> {
  const flow = beginMobileAuthentication();
  const key = passkeyOfferDismissedKey(
    encodeURIComponent(`${flow.apiBase}:${userId}`).replace(/[^A-Za-z0-9_.-]/g, "_"),
  );
  if (offered.has(key)) return;
  offered.add(key);
  try {
    const capabilities = await passwordResetCapabilities();
    flow.requireCurrent();
    if (!(await passkeysAvailable(capabilities))) return;
    const dismissed = await SecureStore.getItemAsync(key);
    flow.requireCurrent();
    if (dismissed !== null) return;
    const headers = await authHeaders();
    flow.requireCurrent();
    const result = await fetchMobileJson<OfferSession | null>(
      `${flow.apiBase}/api/auth/get-session`,
      { credentials: "omit", headers: { origin: "rakazo://", ...headers } },
    );
    flow.requireCurrent();
    if (
      !result.response.ok ||
      result.body?.user?.id !== userId ||
      !result.body.session?.createdAt ||
      !result.body.user.createdAt
    )
      return;
    const dates = {
      userCreatedAt: result.body.user.createdAt,
      sessionCreatedAt: result.body.session.createdAt,
      dismissed: false,
    };
    if (!shouldOfferPasskey({ ...dates, passkeyCount: 0 })) return;
    const keys = await listPasskeys();
    flow.requireCurrent();
    if (!shouldOfferPasskey({ ...dates, passkeyCount: keys.length })) return;
    if (!isActive()) {
      offered.delete(key);
      return;
    }
    const dismiss = () => {
      if (!isActive()) return false;
      try {
        flow.requireCurrent();
      } catch {
        return false;
      }
      void bestEffort("passkey offer set item async", SecureStore.setItemAsync(key, "1"));
      return true;
    };
    Alert.alert(t("Add a passkey for faster sign-in?"), undefined, [
      {
        text: t("Not now"),
        style: "cancel",
        onPress: () => {
          dismiss();
        },
      },
      {
        text: t("Add passkey"),
        onPress: () => {
          if (dismiss())
            void addPasskey().catch(() => {
              if (isActive()) Alert.alert(t("Could not continue"));
            });
        },
      },
    ]);
  } catch {
    offered.delete(key);
  }
}

export function resetPasskeyOffersForTests() {
  offered.clear();
}
