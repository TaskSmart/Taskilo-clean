import { createContext, useContext } from "react";
import { useWindowDimensions } from "react-native";

export const PaneLayoutContext = createContext<{
  width: number;
  inboxBeside: boolean;
  outerLeft: boolean;
  outerRight: boolean;
} | null>(null);

/** Insets belong only to the outside edges of a pane, not its internal divider. */
export function usePaneLayout(insets: { left: number; right: number }) {
  const window = useWindowDimensions();
  const pane = useContext(PaneLayoutContext);
  return {
    width: pane?.width ?? window.width,
    inboxBeside: pane?.inboxBeside ?? false,
    left: pane?.outerLeft === false ? 0 : insets.left,
    right: pane?.outerRight === false ? 0 : insets.right,
  };
}
