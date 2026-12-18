import { botEyeTone, shippedBotAvatarShapePath } from "@rakazo/core";
import { describe, expect, it } from "vitest";
import { mobileBotAvatarPresentation } from "./bot-avatar.js";

describe("mobile bot avatar presentation", () => {
  it("keeps the stored shape path instead of dropping it to a color fill", () => {
    const presented = mobileBotAvatarPresentation("#8B5CF6::shape_3");
    expect(presented).toEqual({
      kind: "shape",
      color: "#A97EFE",
      shapeIndex: 3,
      shapePath: shippedBotAvatarShapePath(3),
    });
    expect(presented.kind === "shape" && presented.shapePath).not.toBe(
      shippedBotAvatarShapePath(0),
    );
  });

  it("uses the shared palette eye color for Amber Gold", () => {
    const presented = mobileBotAvatarPresentation("#EAB308::shape_1");
    expect(presented.kind).toBe("shape");
    if (presented.kind !== "shape") return;
    expect(botEyeTone(presented.color)).toBe("dark");
  });

  it("passes through companions, hex, data images, and remote URLs", () => {
    expect(mobileBotAvatarPresentation("companion:boxi")).toEqual({
      kind: "companion",
      companionId: "boxi",
    });
    expect(mobileBotAvatarPresentation("companion:kilo")).toEqual({
      kind: "companion",
      companionId: "kilo",
    });
    expect(mobileBotAvatarPresentation("#328F52::taskilo_echo-3d-headphones-playful")).toEqual({
      kind: "taskilo",
      color: "#328F52",
      type: "echo-3d-headphones-playful",
    });
    expect(mobileBotAvatarPresentation("data:image/png;base64,abc")).toEqual({
      kind: "image",
      imageUrl: "data:image/png;base64,abc",
    });
    expect(mobileBotAvatarPresentation("https://evil.example/track.png")).toEqual({
      kind: "other",
      raw: "https://evil.example/track.png",
    });
  });

  it("draws a color saved as its earlier value as the current one", () => {
    expect(mobileBotAvatarPresentation("#8B5CF6")).toEqual({ kind: "color", color: "#A97EFE" });
    expect(mobileBotAvatarPresentation("#123456")).toEqual({ kind: "color", color: "#123456" });
  });
});
