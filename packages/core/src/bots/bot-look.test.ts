import { ROBOT_AVATAR_SHAPE_COUNT } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { DEFAULT_BOT_AVATAR_COLOR } from "../avatars/bot-avatar-colors.js";
import { SUPERBOT_AVATAR_SHAPE_KEYS } from "../avatars/superbot-avatar.js";
import { botLookState, botLookWithColor, botLookWithShape, newBotLook } from "./bot-look.js";

describe("newBotLook", () => {
  it("reserves a valid id for the bot preview", () => {
    expect(newBotLook().id).toMatch(/^c[a-z0-9]{24}$/);
  });
});

describe("botLookState", () => {
  it("keeps the shape when the color changes and the color when the shape changes", () => {
    expect(botLookWithColor("#00C972::shape_3", "#FF781C")).toBe("#FF781C::shape_3");
    expect(botLookWithColor("#00C972", "#FF781C")).toBe("#FF781C");
    expect(botLookState(botLookWithShape("#FF781C", 5))).toEqual({
      photo: false,
      shapeIndex: 5,
      taskiloType: null,
      color: "#FF781C",
      defaultLook: false,
    });
  });

  it("recolors a legacy shape using the same Taskilo type that its picker shows", () => {
    expect(SUPERBOT_AVATAR_SHAPE_KEYS).toHaveLength(ROBOT_AVATAR_SHAPE_COUNT);
    const legacy = "#00C972::shape_11";
    expect(botLookState(legacy, "rakazo").taskiloType).toBe("cap");
    expect(botLookWithColor(legacy, "#FF781C", "rakazo")).toBe("#FF781C::taskilo_cap");
    expect(botLookState(legacy, "organic").shapeIndex).toBe(11);
  });

  it("selects a color saved as its earlier value", () => {
    expect(botLookState("#8B5CF6").color).toBe("#A97EFE");
  });

  it("replaces a photo with a plain color", () => {
    const photo = "data:image/webp;base64,AAAA";
    expect(botLookState(photo)).toEqual({
      photo: true,
      shapeIndex: null,
      taskiloType: null,
      color: DEFAULT_BOT_AVATAR_COLOR,
      defaultLook: false,
    });
    expect(botLookWithColor(photo, "#2A92FE")).toBe("#2A92FE");
  });
});
