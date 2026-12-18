import { useLingui } from "@lingui/react/macro";
import type { CoachUnits } from "@rakazo/contracts";
import { coachUnitText } from "@rakazo/i18n/coach-units";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { createContext, useContext, useMemo } from "react";
import { useSpaceQueries } from "../../../lib/query/query";

const CoachUnitsContext = createContext<CoachUnits>("metric");

/** Shows the Coach screens inside it in the owner's saved units. */
export function CoachUnitsProvider({ botId, children }: { botId: string; children: ReactNode }) {
  const queries = useSpaceQueries();
  const saved = useQuery(queries.coach.preferences.queryOptions({ input: { botId } }));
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
