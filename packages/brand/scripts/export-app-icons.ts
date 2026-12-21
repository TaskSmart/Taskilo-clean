import type { AppIcon, EchoLook } from "@rakazo/contracts";
import { BOT_COLOR_LIST, echoType } from "@rakazo/contracts";
import { TASKILO_BOT_GREEN, taskiloBotAvatarSvg } from "@rakazo/core";
import { darkTokens } from "@rakazo/ui-tokens";
import { exportAppIcons } from "@rakazo/ui-tokens/export-app-icons";
import sharp from "sharp";

// Keep the installed icon keys so saved desktop and mobile selections still work.
const looks = {
  sunglasses: ["shades", "blue"],
  headphones: ["headphones", "cyan"],
  beanie: ["graduate", "gray"],
  cap: ["cap", "yellow"],
  tie: ["glasses", "green"],
  "bow-tie": ["bow", "magenta"],
  scarf: ["ears", "violet"],
  flower: ["hearts", "violet"],
  sprout: ["crown", "taskilo-green"],
  feet: ["headband", "orange"],
} satisfies Record<Exclude<AppIcon, "default">, [EchoLook["accessory"], string]>;
const variants = await Promise.all(
  Object.entries(looks).map(async ([id, [type, colorId]]) => {
    const color = BOT_COLOR_LIST.find(({ id }) => id === colorId)?.hex ?? TASKILO_BOT_GREEN;
    const square = await sharp(
      Buffer.from(taskiloBotAvatarSvg(color, echoType({ accessory: type }))),
      { density: 384 },
    )
      .flatten({ background: darkTokens.background })
      .png()
      .toBuffer();
    return { id, square };
  }),
);
await exportAppIcons(variants);
