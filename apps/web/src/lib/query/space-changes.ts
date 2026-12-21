import type { SpaceChangeKind } from "@rakazo/contracts";
import { CAPABILITY_READ_PATHS } from "@rakazo/contracts";
import { refreshQueriesAfterSignal } from "@rakazo/core";
import type { QueryFilters } from "@tanstack/react-query";
import { queryClient } from "./query";
import type { RpcClient } from "./rpc";

type ReadChangeKind = Exclude<SpaceChangeKind, "computerUpdates">;
/** A procedure as its query key ends, typed so a renamed procedure fails to compile here. */
type Procedure = {
  [Router in keyof RpcClient & string]: readonly [Router, keyof RpcClient[Router] & string];
}[keyof RpcClient & string];

const READS: Record<ReadChangeKind, readonly Procedure[]> = {
  deploymentModel: [["adminDashboard", "modelSettings"]],
  capabilities: [],
  integrations: [
    ["connections", "catalog"],
    ["connections", "list"],
    ["connections", "tools"],
  ],
  preferences: [
    ["adminDashboard", "overview"],
    ["adminDashboard", "signupPolicy"],
    ["adminDashboard", "connectors"],
    ["approvalRules", "list"],
    ["approvalRules", "effective"],
    ["autoReview", "get"],
    ["spaceSettings", "overrides"],
  ],
  runs: [
    ["runs", "list"],
    ["routines", "history"],
    ["usage", "breakdown"],
  ],
  routines: [["routines", "list"]],
  nativeCalendar: [],
  coach: [
    ["coach", "reminders"],
    ["coach", "entries"],
    ["coach", "entry"],
    ["coach", "today"],
    ["coach", "progress"],
    ["coach", "activePlan"],
    ["coach", "preferences"],
    ["coach", "reviewPlan"],
    ["coach", "reviewLog"],
    ["coach", "status"],
    ["coach", "foods"],
    ["coach", "exerciseRecords"],
    ["coach", "recipeShopping"],
    ["coach", "pantryRecipes"],
  ],
  meetingCalendar: [["meetingCalendar", "upcoming"]],
  meetings: [
    ["meetings", "list"],
    ["meetings", "transcript"],
  ],
  artifacts: [["artifacts", "listSpace"]],
  pages: [
    ["pages", "get"],
    ["pages", "list"],
    ["pageReviews", "get"],
    ["pageReviews", "list"],
    ["pageReviews", "grants"],
    ["pageReviews", "comments"],
    ["pageReviews", "draft"],
  ],
};

export const isReadChangeKind = (kind: string): kind is ReadChangeKind =>
  Object.hasOwn(READS, kind);

const COACH_WORKSTREAMS = new Set<unknown>(["training", "nutrition", "health"]);

/** Reads again what the server says may have changed; only screens showing it refetch. */
export function spaceChanged(kind: ReadChangeKind, client = queryClient): Promise<void> {
  const procedures = READS[kind].map((procedure) => procedure.join("."));
  const filters: QueryFilters = {
    predicate: ({ queryKey: [path, key] }) => {
      if (kind === "preferences" && key === "pairedPhones") return true;
      if (!Array.isArray(path)) return false;
      if (kind === "deploymentModel" && (path[2] === "me" || path[2] === "models")) return true;
      if (
        kind === "preferences" &&
        (path[2] === "me" ||
          path.slice(-3).join(".") === "models.organizationConnections.available")
      )
        return true;
      if (kind === "capabilities") {
        return CAPABILITY_READ_PATHS.some(
          (procedure) => path.slice(-procedure.split("/").length).join("/") === procedure,
        );
      }
      // Coach workstream reads sit one level deeper, as coach.<workstream>.<read>.
      if (kind === "coach" && path.at(-3) === "coach" && COACH_WORKSTREAMS.has(path.at(-2)))
        return true;
      return procedures.includes(path.slice(-2).join("."));
    },
  };
  return refreshQueriesAfterSignal(client, filters);
}
