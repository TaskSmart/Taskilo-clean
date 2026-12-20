import Constants from "expo-constants";
import { Platform } from "react-native";

export function streetMapEnabled() {
  const extra = Constants.expoConfig?.extra;
  return (
    (Platform.OS === "ios" && extra?.coachIosMap === true) ||
    (Platform.OS === "android" && extra?.coachNativeMap === true)
  );
}
