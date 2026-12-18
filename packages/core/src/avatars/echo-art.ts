import type { EchoLook } from "@rakazo/contracts";

// The website bubble on the same 48-unit artboard as the classic avatars.
export const ECHO_BODY =
  "M4 23C4 11 11 7 23 7C36 7 44 10 44 23C44 35 38 40 25 40C19 40 18 41 12 45C10.5 46 9 45.6 10 43C11 39 10.5 38 8.5 36C5 33 4 29 4 23Z";

const frames = "M4 21L10 23M22 23Q24 21 26 23M38 23L44 21";
const lenses = "M10 23a6 6 0 1 0 12 0a6 6 0 1 0-12 0M26 23a6 6 0 1 0 12 0a6 6 0 1 0-12 0";
type Accessory = { shell?: string; detail?: string; solid?: string };
export const echoAccessories: Record<EchoLook["accessory"], Accessory> = {
  none: {},
  glasses: { detail: frames + lenses },
  headphones: {
    shell:
      "M4 20C5 -5 43 -5 44 20H42C41 -1 7 -1 6 20ZM1 22Q1 18 6 18H7V31H6Q1 31 1 27ZM47 22Q47 18 42 18H41V31H42Q47 31 47 27Z",
    detail: "M7 18Q5 25 7 31M41 18Q43 25 41 31",
  },
  headband: { shell: "M4 14L42 11Q46 11 45 15L4 18Q1 18 4 14Z", detail: "M4 18L44 15" },
  ears: {
    shell: "M7 14Q3 -5 17 8L17 11ZM41 14Q45 -5 31 8L31 11Z",
    detail: "M10 8L12 10M38 8L36 10",
  },
  shades: { detail: frames, solid: lenses },
  crown: {
    shell: "M12 10L10 2L18 6L24 0L30 6L38 2L36 10Z",
    detail: "M12 10Q24 12 36 10",
    solid: "M22.5 6L24 4L25.5 6L24 8Z",
  },
  antenna: {
    shell: "M23 9L24 4H26V9ZM22 4a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0Z",
    detail: "M24 8L25 6",
  },
  bow: {
    shell: "M13 8Q0 -4 4 10Q5 15 13 10Q25 16 22 5Q20 0 13 8Z",
    detail: "M11 7Q13 9 16 7M12 10L14 11",
  },
  graduate: {
    shell: "M3 7L24 1L45 7L24 14ZM39 8H41V16H39Z",
    detail: "M8 9L24 14L40 9",
    solid: "M38 16H42V19H38Z",
  },
  cap: { shell: "M7 15C7 -1 35 -2 40 11L46 13Q48 17 42 17L8 16Z", detail: "M7 15Q28 10 44 15" },
  hearts: {
    detail:
      frames +
      "M16 29L10 23C6 17 13 15 16 19C19 15 26 17 22 23ZM32 29L26 23C22 17 29 15 32 19C35 15 42 17 38 23Z",
  },
};
