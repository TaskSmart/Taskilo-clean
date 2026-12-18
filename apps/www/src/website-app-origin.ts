import { TASKILO_STAGING_ORIGIN } from "@rakazo/contracts";

export function websiteAppOrigin({
  configuredUrl,
  development,
  productionSite,
}: {
  configuredUrl?: string;
  development?: boolean;
  productionSite?: boolean;
}): string | null {
  const value = configuredUrl?.trim();
  if (!value) return development ? "http://localhost:5173" : null;
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.username || url.password) return null;
  if (
    url.protocol !== "https:" &&
    !(
      development &&
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
  )
    return null;
  return productionSite && url.origin === TASKILO_STAGING_ORIGIN ? null : url.origin;
}
