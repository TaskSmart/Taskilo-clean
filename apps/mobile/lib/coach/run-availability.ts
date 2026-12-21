import { requireOptionalNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

export function supportsCoachRun() {
  return (
    (Platform.OS === "ios" || Platform.OS === "android") &&
    Boolean(
      requireOptionalNativeModule("ExpoLocation") &&
        requireOptionalNativeModule("ExpoTaskManager") &&
        requireOptionalNativeModule("ExpoCryptoAES"),
    )
  );
}
