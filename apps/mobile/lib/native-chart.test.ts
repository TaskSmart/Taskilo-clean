import type { MessageBlock } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { mobileChartModel } from "./native-chart";

const chart: Extract<MessageBlock, { kind: "chart" }> = {
  kind: "chart",
  name: "plot-1.png",
  spec: {
    title: "Bitcoin hourly closes",
    x: { label: "Hour" },
    y: { label: "Price", domain: [81_000, 82_000] },
    marks: [
      { type: "lineY", options: { x: "time", y: "price", stroke: "#f7931a" } },
      { type: "dot", options: { x: "time", y: "price", fill: "#f7931a", r: 3 } },
    ],
  },
  data: [
    { time: "10:00", price: 81_200 },
    { time: "11:00", price: 81_650 },
    { time: "12:00", price: 81_500 },
  ],
};

describe("mobileChartModel", () => {
  it("lays out the line and dot chart used by render_plot", () => {
    const model = mobileChartModel(chart, 340, 220);
    expect(model?.title).toBe("Bitcoin hourly closes");
    expect(model?.series.map((series) => series.type)).toEqual(["line", "dot"]);
    expect(model?.series[0]?.points).toHaveLength(3);
    expect(model?.series[0]?.color).toBe("#f7931a");
    expect(model?.yMin).toBe(81_000);
    expect(model?.yMax).toBe(82_000);
    expect(model?.xTicks.map((tick) => tick.label)).toEqual(["10:00", "11:00", "12:00"]);
  });

  it("declines unsupported plots instead of showing a fake graph", () => {
    expect(
      mobileChartModel(
        { ...chart, spec: { marks: [{ type: "geo", options: { x: "time", y: "price" } }] } },
        340,
        220,
      ),
    ).toBeNull();
  });
});
