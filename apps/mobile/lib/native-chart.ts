import type { MessageBlock } from "@rakazo/contracts";

export type MobileChartPoint = {
  x: number;
  y: number;
  xLabel: string;
  yValue: number;
};

export type MobileChartSeries = {
  type: "line" | "dot" | "bar";
  color?: string;
  strokeWidth?: number;
  radius?: number;
  points: MobileChartPoint[];
};

export type MobileChartModel = {
  title: string;
  xLabel?: string;
  yLabel?: string;
  yMin: number;
  yMax: number;
  xTicks: Array<{ x: number; label: string }>;
  yTicks: Array<{ y: number; value: number }>;
  series: MobileChartSeries[];
};

type ChartBlock = Extract<MessageBlock, { kind: "chart" }>;
type PlotMark = { type?: unknown; options?: Record<string, unknown>; data?: unknown[] };

const PLOT_LEFT = 50;
const PLOT_RIGHT = 12;
const PLOT_TOP = 12;
const PLOT_BOTTOM = 34;

/** Build a small native representation for the common charts agents emit on mobile. */
export function mobileChartModel(
  block: ChartBlock,
  width: number,
  height: number,
): MobileChartModel | null {
  const marks = Array.isArray(block.spec.marks) ? (block.spec.marks as PlotMark[]) : [];
  const candidates = marks.flatMap((mark) => {
    const type = mark.type;
    if (type !== "lineY" && type !== "dot" && type !== "barY") return [];
    const options = mark.options ?? {};
    const xKey = typeof options.x === "string" ? options.x : undefined;
    const yKey = typeof options.y === "string" ? options.y : undefined;
    if (!xKey || !yKey) return [];
    const rows = Array.isArray(mark.data) ? mark.data : block.data;
    return [{ mark, type, options, xKey, yKey, rows }];
  });
  if (candidates.length === 0) return null;

  const xValues: string[] = [];
  const seenX = new Set<string>();
  const numericY: number[] = [];
  for (const candidate of candidates) {
    for (const row of candidate.rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      const record = row as Record<string, unknown>;
      const x = record[candidate.xKey];
      const y = numeric(record[candidate.yKey]);
      if (x == null || y == null) continue;
      const label = String(x);
      if (!seenX.has(label)) {
        seenX.add(label);
        xValues.push(label);
      }
      numericY.push(y);
    }
  }
  if (xValues.length === 0 || numericY.length === 0) return null;

  const configuredDomain = chartAxis(block.spec.y)?.domain;
  const configuredMin = numeric(configuredDomain?.[0]);
  const configuredMax = numeric(configuredDomain?.[1]);
  const observedMin = Math.min(...numericY);
  const observedMax = Math.max(...numericY);
  const observedRange = Math.max(observedMax - observedMin, Math.abs(observedMax) * 0.02, 1);
  const yMin = configuredMin ?? observedMin - observedRange * 0.08;
  const yMaxCandidate = configuredMax ?? observedMax + observedRange * 0.08;
  const yMax = yMaxCandidate > yMin ? yMaxCandidate : yMin + 1;
  const plotWidth = Math.max(1, width - PLOT_LEFT - PLOT_RIGHT);
  const plotHeight = Math.max(1, height - PLOT_TOP - PLOT_BOTTOM);
  const xIndex = new Map(xValues.map((value, index) => [value, index]));
  const xPosition = (label: string) => {
    const index = xIndex.get(label) ?? 0;
    return (
      PLOT_LEFT +
      (xValues.length === 1 ? plotWidth / 2 : (index / (xValues.length - 1)) * plotWidth)
    );
  };
  const yPosition = (value: number) => PLOT_TOP + ((yMax - value) / (yMax - yMin)) * plotHeight;

  const series: MobileChartSeries[] = candidates.flatMap((candidate) => {
    const points = candidate.rows.flatMap((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) return [];
      const record = row as Record<string, unknown>;
      const rawX = record[candidate.xKey];
      const yValue = numeric(record[candidate.yKey]);
      if (rawX == null || yValue == null) return [];
      const xLabel = String(rawX);
      return [{ x: xPosition(xLabel), y: yPosition(yValue), xLabel, yValue }];
    });
    if (points.length === 0) return [];
    return [
      {
        type: candidate.type === "lineY" ? "line" : candidate.type === "barY" ? "bar" : "dot",
        color: color(candidate.options.stroke) ?? color(candidate.options.fill),
        strokeWidth: numeric(candidate.options.strokeWidth) ?? undefined,
        radius: numeric(candidate.options.r) ?? undefined,
        points,
      } satisfies MobileChartSeries,
    ];
  });

  const tickIndexes = [...new Set([0, Math.floor((xValues.length - 1) / 2), xValues.length - 1])];
  const yTicks = Array.from({ length: 4 }, (_, index) => {
    const ratio = index / 3;
    const value = yMax - ratio * (yMax - yMin);
    return { y: yPosition(value), value };
  });
  return {
    title:
      (typeof block.spec.title === "string" && block.spec.title.trim()) ||
      block.name.replace(/^plot-\d+\./, "Chart "),
    xLabel: chartAxis(block.spec.x)?.label,
    yLabel: chartAxis(block.spec.y)?.label,
    yMin,
    yMax,
    xTicks: tickIndexes.map((index) => ({ x: xPosition(xValues[index]!), label: xValues[index]! })),
    yTicks,
    series,
  };
}

export const mobileChartInsets = {
  left: PLOT_LEFT,
  right: PLOT_RIGHT,
  top: PLOT_TOP,
  bottom: PLOT_BOTTOM,
} as const;

function chartAxis(value: unknown): { label?: string; domain?: unknown[] } | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const axis = value as Record<string, unknown>;
  return {
    label: typeof axis.label === "string" ? axis.label : undefined,
    domain: Array.isArray(axis.domain) ? axis.domain : undefined,
  };
}

function numeric(value: unknown): number | null {
  const number =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
}

function color(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}
