import type { SearchHit } from "@rakazo/contracts";

import { SEARCH_QUERY_MAX_LENGTH } from "@rakazo/contracts";

import { sliceWellFormed } from "@rakazo/core";

import type { RpcOptions } from "../api/api";

import { rpc } from "../api/api";

/** The exact query the server receives after trimming and safely cutting the raw input. */
export function normalizeSpaceSearchQuery(query: string): string {
  return sliceWellFormed(query.trim(), SEARCH_QUERY_MAX_LENGTH);
}

export async function querySpaceSearch(
  q: string,
  options?: AbortSignal | RpcOptions,
): Promise<SearchHit[]> {
  const query = normalizeSpaceSearchQuery(q);
  if (!query) return [];
  const result = await rpc(
    "search/query",
    { q: query },
    options instanceof AbortSignal ? { signal: options } : options,
  );
  return result.hits;
}
