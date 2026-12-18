import { CoachBarcode } from "@rakazo/contracts";

/** What a catalog shows beside every value it supplies, read from the provider, never hardcoded. */
export type FoodCatalogDescriptor = {
  /** Opaque outside the provider's folder. */
  id: string;
  label: string;
  attribution: string;
  licenseUrl: string;
  barcodeLookup: boolean;
};

/** A product as the catalog holds it, per its stated portion. A value it lacks is null. */
export type CatalogProduct = {
  reference: string;
  name: string;
  portion: string;
  barcode?: string;
  kcal: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  /** When the catalog last changed the product. */
  updatedAt: string;
};

/** A public food catalog behind one provider-neutral boundary. Off unless an operator configures one. */
export interface FoodCatalog {
  describe(): FoodCatalogDescriptor;
  lookupBarcode(barcode: string, signal: AbortSignal): Promise<CatalogProduct[]>;
  search(query: string, signal: AbortSignal): Promise<CatalogProduct[]>;
}

/** A catalog product shaped as a new saved food the owner reviews before anything is kept. */
export type CatalogDraft = {
  food: {
    kind: "food";
    name: string;
    portion: string;
    barcode?: string;
    kcal: number | null;
    protein: number | null;
    carbs: number | null;
    fat: number | null;
  };
  reference: string;
  /** The catalog has not updated the product for a year, so its values may be out of date. */
  stale: boolean;
};

const MATCHES = 10;
const STALE_AFTER_MS = 365 * 24 * 60 * 60 * 1000;

const amount = (value: number | null) =>
  value !== null && Number.isFinite(value) && value >= 0 ? value : null;

/**
 * Looks a typed name or barcode up in the catalog and returns drafts only: nothing is saved here.
 * Every match is returned so the owner chooses between products that share a name or code.
 */
export async function searchFoodCatalog(
  catalog: FoodCatalog,
  query: string,
  { now = new Date(), signal }: { now?: Date; signal: AbortSignal },
): Promise<{ source: FoodCatalogDescriptor; drafts: CatalogDraft[] }> {
  const source = catalog.describe();
  const text = query.trim();
  const code = /^[\d\s-]+$/.test(text) ? text.replace(/\D/g, "") : null;
  const barcode = code && CoachBarcode.safeParse(code).success ? code : null;
  if (code !== null && (barcode === null || !source.barcodeLookup)) return { source, drafts: [] };
  const products = barcode
    ? await catalog.lookupBarcode(barcode, signal)
    : await catalog.search(text, signal);
  const drafts = products.flatMap((product): CatalogDraft[] => {
    const name = product.name.trim().slice(0, 120);
    if (!name) return [];
    const updated = Date.parse(product.updatedAt);
    const code = product.barcode && CoachBarcode.safeParse(product.barcode).success;
    return [
      {
        food: {
          kind: "food",
          name,
          portion: product.portion.trim().slice(0, 120),
          ...(code ? { barcode: product.barcode } : {}),
          kcal: amount(product.kcal),
          protein: amount(product.protein),
          carbs: amount(product.carbs),
          fat: amount(product.fat),
        },
        reference: product.reference,
        stale: !Number.isFinite(updated) || now.getTime() - updated > STALE_AFTER_MS,
      },
    ];
  });
  return { source, drafts: drafts.slice(0, MATCHES) };
}
