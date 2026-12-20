# Coach food catalog and barcode scanning: decision note

Updated 13 December 2026. The private release uses the owner's saved foods. Camera scanning is implemented for rebuilt mobile clients. External sources remain disabled.

## What we want

A barcode or food name that is not among the owner's saved foods could be looked up in a public catalog, shown as a draft food the user reviews and edits, and saved only after they confirm it. Values the catalog does not have stay unknown, never zero.

## Candidate catalogs

|              | Open Food Facts                                                                                                                                                                                                                                                                                                      | USDA FoodData Central                                                                             |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Data license | Database: Open Database License (ODbL 1.0). Individual entries: Database Contents License. Product photos: CC BY-SA.                                                                                                                                                                                                 | Public domain (CC0 1.0).                                                                          |
| Attribution  | Required. Show the source wherever catalog values appear, with a link to the license.                                                                                                                                                                                                                                | Not required; citing FoodData Central is requested.                                               |
| Share-alike  | Applies when a derivative database is publicly used or shared. A private, per-user saved food made from one lookup is a produced work, not a public database, so share-alike does not reach the product. A shared cache we publish or expose to other users would be a derivative database and must stay under ODbL. | None.                                                                                             |
| Caching      | Allowed. Keep provenance (source, barcode, fetch time) on every cached row and refresh stale rows. Do not mix cached rows into a database we publish under another license.                                                                                                                                          | Allowed without conditions.                                                                       |
| Coverage     | Worldwide packaged foods, barcode-first. Values are crowd-sourced and may be missing or wrong.                                                                                                                                                                                                                       | US-centric. Branded Foods carries GTIN/UPC; Foundation and SR Legacy cover generic foods by name. |
| Access       | Public read API, no key. Clients must send an identifying User-Agent and respect published rate limits (product reads and searches are limited separately).                                                                                                                                                          | Free API key from api.data.gov with an hourly request limit per key.                              |

Check each source's current terms and rate limits when the gate is approved; they change.

**Recommendation:** Open Food Facts first for barcodes, USDA FoodData Central second for generic foods by name. Both are optional and off by default.

## Adapter boundary

- Family `food-catalog`, one folder per provider:
  - `packages/adapters/src/providers/food-catalog/open-food-facts/`
  - `packages/adapters/src/providers/food-catalog/usda-fdc/`
- A provider-neutral interface in shared adapter code (outside `providers/`): `lookupBarcode(gtin)` and `search(query)`. Both return draft foods in the existing `food` record shape, with nullable values, plus provenance.
- Each provider's descriptor declares:
  - its attribution text and license link, which the UI reads from the descriptor and never hardcodes;
  - its settings fields (the USDA key);
  - whether it supports barcode lookup.
- Loaded with dynamic `import()` only when an operator configures it. No vendor name outside the provider folders.
- Results arrive as a review card or prefilled new-food form, never a direct write, so every catalog value passes user review.
- Rights depend on where a value came from, so a saved food needs a provenance field before catalog values can be saved. That is a small `food` contract change: an optional source id and a fetch date. No migration, because Coach records are JSON.

## Camera barcode scanning

- The mobile app includes `expo-camera` 58.0.14. The permission prompt covers photos, meals and barcodes. The scanner asks on demand and uses the rear camera while the screen is active.
- Only the recognized digits enter the saved-food lookup or editable barcode field. The scanner sends no image to a catalog. A match or a miss never saves a food or meal automatically.
- Typed and pasted codes remain available on all four clients. A miss can become a custom food with editable portions and nutrition.

## Release conditions

1. Rebuild iOS and Android with the native module. Verify real labels, duplicate callbacks, backgrounding, cancellation, denied permissions and the typed fallback on both phones.
2. Keep external catalog lookups off for this release. Before enabling any source, review its current terms, rate limits, attribution, operator configuration and provenance contract. Keep lookup optional and preserve the private path when a provider is unavailable.
