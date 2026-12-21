import Constants from "expo-constants";
import { Platform } from "react-native";

export function androidStreetMapEnabled() {
  const extra = Constants.expoConfig?.extra;
  return Platform.OS === "android" && extra?.coachNativeMap === true;
}
