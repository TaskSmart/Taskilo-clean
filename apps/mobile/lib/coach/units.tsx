import { useLingui } from "@lingui/react/macro";
import type { CoachUnits } from "@rakazo/contracts";
import { coachUnitText } from "@rakazo/i18n/coach-units";
import type { ReactNode } from "react";
import { createContext, useContext, useMemo } from "react";
import { rpcQuery } from "../query/query";
import { useScreenQuery } from "../query/screen-query";

const CoachUnitsContext = createContext<CoachUnits>("metric");

/** Shows the Coach screens inside it in the owner's saved units. */
export function CoachUnitsProvider({ botId, children }: { botId: string; children: ReactNode }) {
  const saved = useScreenQuery(rpcQuery("coach/preferences", { botId }));
  return (
    <CoachUnitsContext.Provider value={saved.data?.preferences.units ?? "metric"}>
      {children}
    </CoachUnitsContext.Provider>
  );
}

export function useCoachUnits() {
  const units = useContext(CoachUnitsContext);
  const { i18n } = useLingui();
  return useMemo(() => coachUnitText(units), [units, i18n.locale]);
}
