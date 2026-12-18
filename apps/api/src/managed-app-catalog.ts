import type { ConnectorRegistry } from "@rakazo/adapters";
import type { Actor, ConnectionCatalogItem } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging";

/** A catalog is optional setup information; an unavailable provider cannot block creation. */
export async function managedAppCatalog(
  connectors: ConnectorRegistry,
  actor: Actor,
  operationId: string,
  botId?: string,
  timeoutMs = 15_000,
  signal?: AbortSignal,
): Promise<ConnectionCatalogItem[]> {
  const timeout = new AbortController();
  const deadline = setTimeout(() => timeout.abort(), timeoutMs);
  const combined = signal ? AbortSignal.any([timeout.signal, signal]) : timeout.signal;
  let giveUp!: () => void;
  const givenUp = new Promise<ConnectionCatalogItem[]>((resolve) => {
    giveUp = () => resolve([]);
  });
  combined.addEventListener("abort", giveUp, { once: true });
  if (combined.aborted) giveUp();
  try {
    const catalogs = await Promise.all(
      connectors.managedProviders().map((provider) =>
        Promise.race([
          bestEffort(
            "managed app catalog catalogs",
            Promise.resolve().then(() =>
              combined.aborted
                ? []
                : provider.catalog({
                    operationId,
                    traceId: operationId,
                    spaceId: actor.spaceId,
                    userId: actor.userId,
                    botId,
                    signal: combined,
                  }),
            ),
          ).then((value) => value ?? []),
          givenUp,
        ]),
      ),
    );
    return catalogs.flat();
  } finally {
    clearTimeout(deadline);
    combined.removeEventListener("abort", giveUp);
  }
}
