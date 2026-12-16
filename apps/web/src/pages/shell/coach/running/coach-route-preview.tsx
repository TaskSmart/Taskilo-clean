import { useLingui } from "@lingui/react/macro";
import type { CoachRoutePoint } from "@rakazo/contracts";
import { coachRouteDrawing } from "@rakazo/core";

const width = 480;
const height = 200;

/** A route's shape, drawn without a map so no location leaves the app. */
export default function CoachRoutePreview({ points }: { points: readonly CoachRoutePoint[] }) {
  const { t } = useLingui();
  if (!points.length) return null;
  return (
    <svg
      role="img"
      aria-label={t`Route`}
      viewBox={`0 0 ${width} ${height}`}
      className="h-auto w-full rounded-xl bg-muted text-foreground"
    >
      {coachRouteDrawing(points, width, height).map((segment, index) =>
        segment.length === 1 ? (
          <circle key={index} cx={segment[0]?.x} cy={segment[0]?.y} r={3} fill="currentColor" />
        ) : (
          <polyline
            key={index}
            points={segment.map(({ x, y }) => `${x},${y}`).join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth={3}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ),
      )}
    </svg>
  );
}
