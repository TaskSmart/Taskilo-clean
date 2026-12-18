import { t } from "@lingui/core/macro";
import type { AppIcon } from "@rakazo/contracts";

export function appIconLabel(icon: AppIcon): string {
  switch (icon) {
    case "default":
      return t`Taskilo`;
    case "sunglasses":
      return t`Shades`;
    case "headphones":
      return t`Headphones`;
    case "beanie":
      return t`Graduate`;
    case "cap":
      return t`Cap`;
    case "tie":
      return t`Glasses`;
    case "bow-tie":
      return t`Bow`;
    case "scarf":
      return t`Cat ears`;
    case "flower":
      return t`Hearts`;
    case "sprout":
      return t`Crown`;
    case "feet":
      return t`Headband`;
  }
}
