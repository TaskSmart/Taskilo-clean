import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { currentApiBase } from "../api/api";
import { isManagedDistribution } from "../api/endpoint";

const key = "taskilo.notification-delivery";
const registrations = new Set<Promise<unknown>>();
let stored: string | null | undefined;

export function remotePushAvailable() {
  return (
    Boolean(Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId) &&
    (Platform.OS !== "android" || Constants.expoConfig?.extra?.androidRemoteNotifications === true)
  );
}

export function localOnly() {
  if (!remotePushAvailable()) return true;
  try {
    if (stored === undefined) stored = SecureStore.getItem(key);
    // Opting in on one host does not grant the next host permission to register this phone.
    return stored === null ? !isManagedDistribution() : stored !== currentApiBase();
  } catch {
    // A locked keychain cannot authorize a remote registration.
    return true;
  }
}

export function remoteRegistration<T>(register: () => Promise<T>): Promise<T | undefined> {
  if (localOnly()) return Promise.resolve(undefined);
  const request = register();
  registrations.add(request);
  return request.finally(() => registrations.delete(request));
}

export async function setLocalOnly(enabled: boolean) {
  const next = enabled ? "local" : currentApiBase();
  SecureStore.setItem(key, next);
  stored = next;
  // Let registrations already sent settle before unregistering the session.
  if (enabled) await Promise.allSettled([...registrations]);
}
