import { loadIntegrationCatalog } from "./integration-catalog";

export type { Integration } from "./integration-catalog";
export { integrationClaimPath, integrationPath, integrationUrlSlug } from "./integration-catalog";

export const INTEGRATIONS = await loadIntegrationCatalog(
  process.env.TASKILO_INTEGRATION_CATALOG,
  process.env.TASKILO_INTEGRATION_CLAIMS,
);
