# Taskilo companions

| Companion | Description                          | Motion character                          |
| --------- | ------------------------------------ | ----------------------------------------- |
| Cloud     | A curious little cloud               | Balanced idle motion                      |
| Sprout    | Your cheerful little sprout          | Balanced idle motion                      |
| Ember     | A bright little spark                | Balanced idle motion                      |
| Luna      | A gentle moonlit bunny               | Balanced idle motion                      |
| Sunny     | Your little ray of sunshine          | Balanced idle motion                      |
| Pebble    | A cool little explorer               | Balanced idle motion                      |
| Mochi     | A sweet little daydreamer            | Balanced idle motion                      |
| Ripple    | A playful splash of energy           | Balanced idle motion                      |
| Bleuy     | Curious, playful and a little cheeky | Lively tilt and curious gaze              |
| Forti     | Calm focus and big encouragement     | Steady movement and a larger success lift |
| Oyama     | Quiet strength and a black belt      | Minimal, composed movement                |
| Boxi      | Big gloves and bright energy         | Fast blink and energetic movement         |

## Taskilo Dojo class

| Companion | Description                                  | Motion character                 |
| --------- | -------------------------------------------- | -------------------------------- |
| Kilo      | Confident leadership with a black-belt focus | Composed, steady movement        |
| Sora      | Quick ideas and optimistic momentum          | Curious gaze and lively movement |
| Miko      | Creative courage with a gentle touch         | Warm, balanced movement          |
| Nori      | Strategic, observant and composed            | Minimal, thoughtful movement     |

## Rendering contract

1. Keep saved IDs stable and resolve unknown values to `cloud`.
2. Use the Taskilo logo as the complete anatomy of every companion. Do not place the Taskilo T over an unrelated animal or legacy mascot body.
3. Render from the shared vector source in `src/pets.ts`. Every preset exposes the same named layers: `ornament`, `antenna-stems`, `antenna-tips`, `body`, `body-accent`, `t-face`, and `pupils`.
4. Change a companion through its preset or an explicit `TaskiloPetAppearanceOverride`. Body color, accent, antenna color, antenna-tip style, face, pupils, and optional silhouette ornament remain independently editable.
5. Use the shared `idle`, `working`, `listening`, `speaking`, and `celebrating` states and disable optional motion when Reduced Motion is enabled.
6. Announce the companion name and current assistant state to accessibility services.
7. Keep appearance independent from assistant identity, instructions, permissions, and voice.

## Editable logo system

`TASKILO_PET_PRESETS` is the production source of truth for web, desktop, iOS, and Android. `taskiloPetSvg()` produces deterministic SVG with no embedded raster image, and `taskiloPetDataUrl()` is available where a URL is required. Historical PNG and WebP artwork remains in the repository for reference only and is not used by the runtime companion renderers.

Role identity comes from color, antenna-tip geometry, accent shape, and restrained ornaments while the recognizable Taskilo logo remains unchanged.
