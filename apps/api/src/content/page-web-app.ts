import type { Actor } from "@rakazo/contracts";
import { PAGE_WEB_APP_SPACE_PARAM, pageWebAppPath, pageWebAppUrl } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { IsolationError, runAsTenant } from "@rakazo/db";
import type { Hono } from "hono";

const PRIVATE_HEADERS = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

export function mountPageWebApp(
  app: Hono,
  deps: {
    prisma: PrismaClient;
    sessionActor: (request: Request, spaceId?: string | null) => Promise<Actor | null>;
  },
) {
  app.get("/api/v1/pages/:pageId/app.webmanifest", async (c) => {
    const missing = () => c.json({ error: "Not found" }, 404, PRIVATE_HEADERS);
    const pageId = c.req.param("pageId");
    try {
      const actor = await deps.sessionActor(c.req.raw, c.req.query(PAGE_WEB_APP_SPACE_PARAM));
      if (!actor) return c.json({ error: "Unauthorized" }, 401, PRIVATE_HEADERS);
      const page = await runAsTenant(actor, () =>
        deps.prisma.page.findFirst({
          where: { id: pageId, userId: actor.userId, spaceId: actor.spaceId },
          select: { title: true },
        }),
      );
      if (!page) return missing();
      const path = pageWebAppPath(pageId);
      const icons = [192, 512].flatMap((size) =>
        ["any", "maskable"].map((purpose) => ({
          src: `/icon-${size}.png`,
          sizes: `${size}x${size}`,
          type: "image/png",
          purpose,
        })),
      );
      return c.body(
        JSON.stringify({
          id: path,
          name: page.title,
          short_name: page.title,
          start_url: pageWebAppUrl(pageId, actor.spaceId),
          scope: path,
          display: "standalone",
          icons,
        }),
        200,
        { ...PRIVATE_HEADERS, "content-type": "application/manifest+json; charset=utf-8" },
      );
    } catch (error) {
      if (error instanceof IsolationError) return missing();
      throw error;
    }
  });
}
