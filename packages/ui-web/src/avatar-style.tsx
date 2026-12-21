import type { AvatarStyle } from "@rakazo/contracts";
import { createContext, useContext } from "react";

export type { AvatarStyle } from "@rakazo/contracts";

const AvatarStyleContext = createContext<AvatarStyle>("organic");
export const AvatarStyleProvider = AvatarStyleContext.Provider;
export function useAvatarStyle(): AvatarStyle {
  return useContext(AvatarStyleContext);
}
