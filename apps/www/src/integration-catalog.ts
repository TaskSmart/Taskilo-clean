import { open } from "node:fs/promises";
import { fetchSafeWebText } from "@rakazo/adapters/web-fetch";
import { PluginSubmissionHttpsUrlSchema } from "@rakazo/contracts";
import { z } from "zod";

export const IntegrationSchema = z.object({
  slug: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/),
  name: z.string().trim().min(1).max(80),
  description: z.string().max(2000),
  logo: PluginSubmissionHttpsUrlSchema.nullable(),
  categories: z.array(z.string().max(100)).max(20),
  auth: z.enum(["oauth", "key", "none"]),
  actions: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        description: z.string().max(2000),
        readOnly: z.boolean(),
      }),
    )
    .max(1000),
});
export type Integration = z.infer<typeof IntegrationSchema> & { website?: string };
const CatalogSchema = z.object({
  version: z.literal(1),
  integrations: z.array(IntegrationSchema).max(10_000),
});
const ClaimsSchema = z.object({
  claims: z
    .array(
      z.object({
        slug: z
          .string()
          .max(100)
          .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
        website: PluginSubmissionHttpsUrlSchema,
      }),
    )
    .max(1000),
});
export const integrationUrlSlug = (slug: string) => slug.replaceAll("_", "-");
export const integrationPath = (slug: string) => `/integrations/${integrationUrlSlug(slug)}/`;
export const integrationClaimPath = (slug: string) => `${integrationPath(slug)}claim/`;
const MAX_BYTES = 4 * 1024 * 1024;

/** Configured sources are bounded, and remote sources use the existing DNS-pinned fetcher. */
export async function readIntegrationSource(source: string): Promise<string> {
  if (/^https:\/\//i.test(source)) {
    PluginSubmissionHttpsUrlSchema.parse(source);
    return (
      await fetchSafeWebText(source, {
        maxBytes: MAX_BYTES,
        timeoutMs: 15_000,
        maxRedirects: 0,
        allowedPorts: [443],
      })
    ).body;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(source))
    throw new Error("Catalog sources must be a local path or HTTPS URL");
  const file = await open(source, "r");
  try {
    if (!(await file.stat()).isFile()) throw new Error("Catalog source must be a file");
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > MAX_BYTES) throw new Error("Catalog exceeds the 4 MiB limit");
    return buffer.subarray(0, offset).toString("utf8");
  } finally {
    await file.close();
  }
}

/** No default external catalog: a Taskilo operator supplies the data they publish. */
export async function loadIntegrationCatalog(
  catalogSource?: string,
  claimsSource?: string,
  read = readIntegrationSource,
): Promise<Integration[]> {
  if (!catalogSource?.trim()) return [];
  const { integrations } = CatalogSchema.parse(JSON.parse(await read(catalogSource.trim())));
  const slugs = new Set<string>();
  for (const integration of integrations) {
    const slug = integrationUrlSlug(integration.slug);
    if (slugs.has(slug)) throw new Error(`Duplicate integration page: ${slug}`);
    slugs.add(slug);
  }
  let claims = new Map<string, string>();
  if (claimsSource?.trim()) {
    try {
      const result = ClaimsSchema.parse(JSON.parse(await read(claimsSource.trim())));
      claims = new Map(result.claims.map((claim) => [claim.slug, claim.website]));
    } catch {
      console.warn("Approved integration claims unavailable; publishing without owner links.");
    }
  }
  return integrations
    .map((integration) => ({
      ...integration,
      website: claims.get(integrationUrlSlug(integration.slug)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}
