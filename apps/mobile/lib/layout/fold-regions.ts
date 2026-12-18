import { requireOptionalNativeModule } from "expo-modules-core";
import { useEffect, useState } from "react";
import { Platform } from "react-native";

export type FoldRegion = { x: number; y: number; width: number; height: number };
/** Native payloads are bounded and validated before they influence layout. */
export function normalizedFoldRegions(value: unknown): FoldRegion[] {
  if (!Array.isArray(value) || value.length > 16) return [];
  return value
    .filter(
      (region): region is FoldRegion =>
        region !== null &&
        typeof region === "object" &&
        [region.x, region.y, region.width, region.height].every(
          (part) => typeof part === "number" && Number.isFinite(part) && Math.abs(part) <= 100_000,
        ) &&
        region.width >= 0 &&
        region.height >= 0,
    )
    .map(({ x, y, width, height }) => ({ x, y, width, height }));
}

type FoldModule = {
  getRegions(): Promise<FoldRegion[]>;
  addListener(
    event: "onChange",
    listener: (event: { regions: FoldRegion[] }) => void,
  ): { remove(): void };
};

const nativeFold =
  Platform.OS === "ios" ? requireOptionalNativeModule<FoldModule>("RakazoFoldRegions") : null;

/** Optional so an updated bundle also runs on binaries built before fold support. */
export function useFoldRegions(): FoldRegion[] {
  const [regions, setRegions] = useState<FoldRegion[]>([]);
  useEffect(() => {
    if (!nativeFold) return;
    let current = true;
    let changed = false;
    const subscription = nativeFold.addListener("onChange", (event) => {
      changed = true;
      if (current) setRegions(normalizedFoldRegions(event.regions));
    });
    void nativeFold
      .getRegions()
      .then((initial) => {
        if (current && !changed) setRegions(normalizedFoldRegions(initial));
      })
      .catch(() => undefined);
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  return regions;
}
