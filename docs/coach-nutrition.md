# Coach nutrition

## Optional catalogs

Configure these settings on the API process and restart it. Unset either setting to disable that catalog. Keep the recipe key in the server's secret store. Never include it in a mobile, desktop or browser bundle.

| API setting                | Value                                             | Where to use it                                                                                                       |
| -------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `COACH_FOOD_CATALOG`       | `enabled`                                         | In Saved foods, search by name or barcode, then choose the external search.                                           |
| `COACH_RECIPE_CATALOG_KEY` | A recipe catalog key approved for this deployment | In Recipes, open Browse recipes, leave the diet filter unrestricted and type a dish name. Choose the external search. |

The first search uses personal foods or built-in recipes. Only the explicit external action sends the search term or barcode to the selected catalog through the server. The request does not include the user's diary, photos or health profile. The source link opens the original record. Results are drafts. Review portions and ingredients before saving. Product values use a 100 g reference portion. A recipe starts as one batch. Set the actual yield and fill in missing nutrition where available.

## Diary and shopping

The week runs Monday through Sunday. The arrows keep the weekday selected. Today returns to the current date. Weekly report counts days with data for each metric separately. Averages use those days only. Missing values stay blank and estimates are marked.

Under Nutrition, expand Groceries and Shopping reminder. Choose a weekday and a time in the displayed time zone. The reminder is off until saved. It uses the existing routine scheduler and private Coach conversation. It skips purchased items and respects quiet hours. Manage custom schedules in Routines.

## Acceptance checks

With a disposable account, log water and a meal on separate dates. Change weeks, return to the dates and compare the report with the saved entries. Verify another member cannot read the records. Review an external food and a recipe, then cancel each and verify there are no new saved entries. Confirm an outstanding item triggers a private reminder and a completed list does not. On a physical phone check camera access, barcode capture, image review and notification delivery with test data.
