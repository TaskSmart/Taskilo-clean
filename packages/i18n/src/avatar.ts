import { t } from "@lingui/core/macro";
import type { EchoLook, TaskiloBotType } from "@rakazo/contracts";
import {
  DEFAULT_ECHO,
  ECHO_ACCESSORIES,
  ECHO_PERSONALITIES,
  echoType,
  parseEchoType,
} from "@rakazo/contracts";

export function avatarChoices(type: TaskiloBotType | null) {
  const echo = parseEchoType(type);
  const look = echo ?? DEFAULT_ECHO;
  const accessories: Record<EchoLook["accessory"], string> = {
    none: t`No accessory`,
    glasses: t`Glasses`,
    headphones: t`Headphones`,
    headband: t`Headband`,
    ears: t`Cat ears`,
    shades: t`Shades`,
    crown: t`Crown`,
    antenna: t`Antenna`,
    bow: t`Bow`,
    graduate: t`Graduate`,
    cap: t`Cap`,
    hearts: t`Hearts`,
  };
  const personalities: Record<EchoLook["personality"], string> = {
    friendly: t`Friendly`,
    curious: t`Curious`,
    playful: t`Playful`,
  };
  return {
    echo,
    styles: [
      { key: "flat", label: t`Flat`, type: echoType({ ...look, style: "flat" }) },
      { key: "3d", label: t`3D`, type: echoType({ ...look, style: "3d" }) },
    ],
    accessories: ECHO_ACCESSORIES.map((accessory) => ({
      key: accessory,
      label: accessories[accessory],
      type: echoType({ ...look, accessory }),
    })),
    personalities: ECHO_PERSONALITIES.map((personality) => ({
      key: personality,
      label: personalities[personality],
      type: echoType({ ...look, personality }),
    })),
  };
}
