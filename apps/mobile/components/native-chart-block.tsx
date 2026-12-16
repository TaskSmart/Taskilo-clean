import type { MessageBlock } from "@rakazo/contracts";
import { Text, useWindowDimensions, View } from "react-native";
import Svg, { Circle, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import { mobileTokens } from "../lib/appearance/appearance";
import { useI18n } from "../lib/i18n/i18n";
import { mobileChartInsets, mobileChartModel } from "../lib/native-chart";

const CHART_HEIGHT = 230;

export function NativeChartBlock({ block }: { block: Extract<MessageBlock, { kind: "chart" }> }) {
  const tokens = mobileTokens();
  const { t } = useI18n();
  const { width: viewportWidth } = useWindowDimensions();
  const width = Math.min(Math.max(280, Math.round(viewportWidth * 0.82)), 400);
  const model = mobileChartModel(block, width, CHART_HEIGHT);

  if (!model) {
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={block.name}
        style={{
          width,
          borderRadius: 18,
          borderWidth: 1,
          borderColor: tokens.border,
          backgroundColor: tokens.card,
          padding: 14,
        }}
      >
        <Text style={{ color: tokens.cardForeground, fontSize: 15, fontWeight: "600" }}>
          {block.name}
        </Text>
        <Text style={{ color: tokens.mutedForeground, fontSize: 13, marginTop: 4 }}>
          {t("This chart type is not available on mobile yet.")}
        </Text>
      </View>
    );
  }

  const plotBottom = CHART_HEIGHT - mobileChartInsets.bottom;
  const plotRight = width - mobileChartInsets.right;
  const defaultColor = tokens.primary;
  const barCount = Math.max(
    1,
    model.series.find((series) => series.type === "bar")?.points.length ?? 1,
  );
  const barWidth = Math.max(3, (plotRight - mobileChartInsets.left) / barCount - 5);

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={model.title}
      style={{
        width,
        borderRadius: 20,
        borderWidth: 1,
        borderColor: tokens.border,
        backgroundColor: tokens.card,
        paddingTop: 14,
        overflow: "hidden",
      }}
    >
      <Text
        style={{
          color: tokens.cardForeground,
          fontSize: 14.5,
          lineHeight: 20,
          fontWeight: "700",
          paddingHorizontal: 14,
          marginBottom: 4,
        }}
      >
        {model.title}
      </Text>
      <Svg width={width} height={CHART_HEIGHT}>
        {model.yTicks.map((tick, index) => (
          <Line
            key={`grid-${index}`}
            x1={mobileChartInsets.left}
            x2={plotRight}
            y1={tick.y}
            y2={tick.y}
            stroke={tokens.border}
            strokeWidth={1}
          />
        ))}
        <Line
          x1={mobileChartInsets.left}
          x2={mobileChartInsets.left}
          y1={mobileChartInsets.top}
          y2={plotBottom}
          stroke={tokens.mutedForeground}
          strokeWidth={1}
        />
        <Line
          x1={mobileChartInsets.left}
          x2={plotRight}
          y1={plotBottom}
          y2={plotBottom}
          stroke={tokens.mutedForeground}
          strokeWidth={1}
        />
        {model.yTicks.map((tick, index) => (
          <SvgText
            key={`y-${index}`}
            x={mobileChartInsets.left - 6}
            y={tick.y + 4}
            fill={tokens.mutedForeground}
            fontSize={10}
            textAnchor="end"
          >
            {compactNumber(tick.value)}
          </SvgText>
        ))}
        {model.xTicks.map((tick, index) => (
          <SvgText
            key={`x-${index}`}
            x={tick.x}
            y={plotBottom + 17}
            fill={tokens.mutedForeground}
            fontSize={9}
            textAnchor={
              index === 0 ? "start" : index === model.xTicks.length - 1 ? "end" : "middle"
            }
          >
            {shortLabel(tick.label)}
          </SvgText>
        ))}
        {model.series.map((series, index) => {
          const stroke = series.color ?? defaultColor;
          if (series.type === "line") {
            const path = series.points
              .map((point, pointIndex) => `${pointIndex === 0 ? "M" : "L"}${point.x},${point.y}`)
              .join(" ");
            return (
              <Path
                key={`line-${index}`}
                d={path}
                fill="none"
                stroke={stroke}
                strokeWidth={series.strokeWidth ?? 2.5}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            );
          }
          if (series.type === "bar") {
            return series.points.map((point, pointIndex) => (
              <Rect
                key={`bar-${index}-${pointIndex}`}
                x={point.x - barWidth / 2}
                y={point.y}
                width={barWidth}
                height={Math.max(1, plotBottom - point.y)}
                rx={2}
                fill={stroke}
              />
            ));
          }
          return series.points.map((point, pointIndex) => (
            <Circle
              key={`dot-${index}-${pointIndex}`}
              cx={point.x}
              cy={point.y}
              r={series.radius ?? 3}
              fill={stroke}
            />
          ));
        })}
        {model.xLabel ? (
          <SvgText
            x={plotRight}
            y={CHART_HEIGHT - 4}
            fill={tokens.mutedForeground}
            fontSize={9}
            textAnchor="end"
          >
            {model.xLabel}
          </SvgText>
        ) : null}
      </Svg>
    </View>
  );
}

function compactNumber(value: number): string {
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}m`;
  if (absolute >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  if (absolute >= 10) return Math.round(value).toLocaleString();
  return value.toFixed(1).replace(/\.0$/, "");
}

function shortLabel(value: string): string {
  if (value.length <= 12) return value;
  const time = value.match(/(\w{3}\s+\d{1,2})\s+(\d{2}:\d{2})/);
  return time ? `${time[1]} ${time[2]}` : `${value.slice(0, 11)}…`;
}
