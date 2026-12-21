# Taskilo brand

This package is the source of truth for Taskilo identity assets shared by web, Electron, and Expo.

## Structure

- `assets/logos`: scalable primary, monochrome, and lockup artwork.
- `assets/companions`: historical raster references and export tooling.
- `assets/concepts`: inactive visual explorations kept outside the production catalog.
- `src`: stable companion identifiers, display metadata, palette references, and motion profiles.
- `docs`: generation prompts and implementation decisions.

Every active companion is generated from the Taskilo logo by the layered vector system in `src/pets.ts`. Body, accent, antenna stems, antenna tips, white T-face, pupils, and optional role ornaments remain independently editable. The same deterministic SVG renders on web, desktop, iOS, and Android. Selection changes appearance only; it never changes the assistant's permissions, voice, memory, or personality.

The stable catalog keeps all existing persisted IDs while replacing runtime raster artwork with Taskilo-native logo presets. Historical artwork is retained for provenance but is not imported by production avatar renderers.

The legacy geometric avatar value remains a valid fallback until migrations have shipped on every client. Unknown companion identifiers resolve to Cloud.
