import { TASKILO_COMPANION_IDS } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import {
  TASKILO_PET_LAYER_IDS,
  TASKILO_PET_PRESETS,
  taskiloPetAppearance,
  taskiloPetSvg,
} from "./pets.js";

describe("Taskilo layered pets", () => {
  it("defines an editable preset for every persisted companion", () => {
    expect(Object.keys(TASKILO_PET_PRESETS).sort()).toEqual([...TASKILO_COMPANION_IDS].sort());
  });

  it.each(TASKILO_COMPANION_IDS)("renders %s from named vector layers", (companionId) => {
    const svg = taskiloPetSvg(companionId);
    for (const layer of TASKILO_PET_LAYER_IDS) {
      expect(svg).toContain(`data-layer="${layer}"`);
    }
    expect(svg).not.toContain("<image");
  });

  it.each(TASKILO_COMPANION_IDS)("keeps %s on the clean logo silhouette", (companionId) => {
    const appearance = taskiloPetAppearance(companionId);
    const svg = taskiloPetSvg(companionId);

    expect(appearance.silhouette).toBe("plain");
    expect(appearance.antennaTip).toBe("round");
    expect(appearance.palette.antenna).toBe("#14B8A6");
    expect(appearance.palette.antennaTip).toBe("#14B8A6");
    expect(svg).toContain('<g data-layer="ornament"></g>');
    expect(svg).not.toContain("cloud-puffs");
    expect(svg).not.toContain("bow-loops");
    expect(svg).not.toContain("sensory-frills");
  });

  it("supports independent color and antenna overrides", () => {
    const appearance = taskiloPetAppearance("bleuy", {
      palette: { body: "#123456", antenna: "#654321" },
      antennaTip: "diamond",
    });
    expect(appearance.palette.body).toBe("#123456");
    expect(appearance.palette.antenna).toBe("#654321");
    expect(appearance.palette.face).toBe("#FFFFFF");
    expect(appearance.antennaTip).toBe("diamond");

    const svg = taskiloPetSvg("bleuy", {
      palette: { body: "#123456" },
      antennaTip: "diamond",
    });
    expect(svg).toContain('fill="#123456"');
    expect(svg).toContain('d="m34 3 10 10-10 10-10-10Z"');
  });

  it("uses the preset when a layer override is not a hex color", () => {
    const svg = taskiloPetSvg("cloud", { palette: { body: '"><script>alert(1)</script>' } });
    expect(svg).not.toContain("<script>");
    expect(svg).toContain(`fill="${TASKILO_PET_PRESETS.cloud.palette.body}"`);
    const styled = taskiloPetSvg("cloud", { palette: { antennaTip: "red;display:none" } });
    expect(styled).not.toContain("display:none");
  });

  it.each(TASKILO_COMPANION_IDS)("renders design H volume for %s without raster textures", (id) => {
    const svg = taskiloPetSvg(id);
    expect(svg).toContain('data-design="h-3d"');
    expect(svg).toContain("<radialGradient");
    expect(svg).toContain("<linearGradient");
    expect(svg).toContain('data-layer="ground-shadow"');
    expect(svg).not.toContain("<filter");
    expect(svg).not.toContain("<foreignObject");
    expect(svg).not.toContain("<image");
    // One continuous T, with no separate outlined stem or faceplate seam.
    const face = svg.match(/<g data-layer="t-face">([\s\S]*?)<\/g>/)?.[1];
    expect(face?.match(/<path /g)).toHaveLength(1);
    expect(face).toContain('d="M34 51h60v16H72v25H56V67H34Z"');
  });

  it("isolates paint references for repeated and independently customized avatars", () => {
    const first = taskiloPetSvg("bleuy", {}, "roster");
    const second = taskiloPetSvg("bleuy", {}, "chat");
    const customized = taskiloPetSvg("bleuy", { palette: { body: "#123456" } }, "roster");
    const ids = (svg: string) => [...svg.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
    expect(ids(first).length).toBeGreaterThan(0);
    expect(ids(first).some((id) => ids(second).includes(id))).toBe(false);
    expect(ids(first).some((id) => ids(customized).includes(id))).toBe(false);
    for (const svg of [first, second, customized]) {
      for (const reference of svg.matchAll(/url\(#([^)]+)\)/g)) {
        expect(ids(svg)).toContain(reference[1]);
      }
    }
    expect(taskiloPetSvg("bleuy", {}, "roster")).toBe(first);
  });

  it("keeps the default geometry identical across all body colors", () => {
    const normalize = (svg: string) =>
      svg
        .replace(/taskilo-h-[a-z0-9]+/g, "paint")
        .replace(/data-taskilo-pet="[^"]+"/, 'data-taskilo-pet="companion"')
        .replace(/#[\dA-Fa-f]{6}/g, "color");
    const master = normalize(taskiloPetSvg("bleuy"));
    for (const id of TASKILO_COMPANION_IDS) {
      expect(normalize(taskiloPetSvg(id))).toBe(master);
    }
  });
});
