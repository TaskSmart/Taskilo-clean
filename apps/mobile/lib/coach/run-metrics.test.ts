import { describe, expect, it } from "vitest";
import { currentRunKph, routeCamera, runDuration } from "./run-metrics";

const origin = { latitude: 0, longitude: 0, timestamp: 1000, startsSegment: true };
const next = { ...origin, longitude: 0.0001, timestamp: 6000, startsSegment: false };

describe("live Coach run", () => {
  it("uses recent motion in the current segment only", () => {
    const resumed = { ...origin, longitude: 1, timestamp: 7000 };
    expect(currentRunKph([origin, next], 1000, 6000)).toBeCloseTo(8, 1);
    expect(currentRunKph([origin, next, resumed], 1000, 7000)).toBe(0);
    expect(currentRunKph([origin, next], 7000, 7000)).toBe(0);
    expect(currentRunKph([origin, next], null, 7000)).toBe(0);
    expect(currentRunKph([origin, next], 1000, 22000)).toBe(0);
  });
  it("keeps hour-long recordings legible", () => {
    expect(runDuration(3663)).toBe("1:01:03");
  });
  it("keeps street context at the first fix and fits routes across the date line", () => {
    expect(routeCamera([origin], 390, 600, true)?.zoom).toBe(16);
    const fit = routeCamera(
      [
        { ...origin, longitude: 179.99 },
        { ...next, longitude: -179.99 },
      ],
      390,
      600,
      true,
    );
    expect(Math.abs(fit?.coordinates.longitude ?? 0)).toBeCloseTo(180);
    expect(fit?.zoom).toBeGreaterThan(12);
  });
  it("allows for the shorter viewport and latitude when fitting a northbound run", () => {
    const path = [
      { ...origin, latitude: 65 },
      { ...next, latitude: 65.01 },
    ];
    const portrait = routeCamera(path, 360, 640, true);
    const landscape = routeCamera(path, 640, 360, true);
    expect(landscape?.zoom).toBeLessThan(portrait?.zoom ?? 0);
  });
});
