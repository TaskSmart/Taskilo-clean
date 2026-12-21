import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const read = (name: string) => readFileSync(path.join(repoRoot, name), "utf8");

describe("Hostinger staging edge", () => {
  it("serves marketing at the root while preserving product and API routes", () => {
    const caddy = read("infra/compose/Caddyfile.hostinger");
    expect(caddy).toContain('X-Robots-Tag "noindex, nofollow"');
    expect(caddy).toContain("handle /api/*");
    expect(caddy).toContain("reverse_proxy api:3100");
    expect(caddy).toContain("@product path");
    for (const route of ["/assets/*", "/app/*", "/sign-in", "/sign-up", "/integrations/setup"]) {
      expect(caddy).toContain(route);
    }
    expect(caddy).toMatch(/handle @product \{[\s\S]*reverse_proxy web:5173/);
    expect(caddy).toMatch(/handle \{[\s\S]*reverse_proxy www:4321/);
  });

  it("runs the checked-in marketing app as a private compose service", () => {
    const compose = parse(read("infra/compose/docker-compose.hostinger.yml")) as {
      services: Record<string, Record<string, unknown>>;
    };
    const www = compose.services.www;
    const caddy = compose.services.caddy;
    if (!www || !caddy) throw new Error("Hostinger compose services are missing");
    expect(www.build).toMatchObject({ target: "marketing" });
    expect(www.command).toEqual(["caddy", "file-server", "--listen", ":4321", "--root", "/srv"]);
    expect(www.ports).toBeUndefined();
    expect(www.read_only).toBe(true);
    const dockerfile = read("infra/compose/Dockerfile");
    expect(dockerfile).toContain("ENV ASTRO_TELEMETRY_DISABLED=1");
    expect(dockerfile).toContain("RUN pnpm --filter @rakazo/www build");
    expect(dockerfile).toContain("COPY --from=marketing-build /app/apps/www/dist/ /srv/");
    expect(www.expose).toContain("4321");
    expect(www.networks).toContain("edge");
    expect(caddy.depends_on).toHaveProperty("www");
  });

  it("offers phone pairing on staging with an explicit operator opt-out", () => {
    const compose = parse(read("infra/compose/docker-compose.hostinger.yml"));
    expect(compose.services.api.environment.RAKAZO_DESKTOP_PHONE_PAIRING).toBe(
      `\${RAKAZO_DESKTOP_PHONE_PAIRING:-true}`,
    );
  });

  it("enables both halves of the local-agent transport on staging", () => {
    const compose = parse(read("infra/compose/docker-compose.hostinger.yml")) as {
      services: Record<string, { environment?: Record<string, string> }>;
    };
    expect(compose.services.api?.environment).toMatchObject({ LOCAL_AGENT_ENABLED: "true" });
    expect(compose.services.worker?.environment).toMatchObject({ LOCAL_AGENT_ENABLED: "true" });

    const prepare = read("infra/compose/prepare-hostinger-env.sh");
    expect(prepare).toContain("LOCAL_AGENT_ENABLED=true");
    expect(prepare).toContain(
      "RAKAZO_COMPOSE_FILE=infra/compose/docker-compose.prod.yml:infra/compose/docker-compose.hostinger.yml:infra/compose/docker-compose.admin.yml",
    );
    expect(prepare).toContain("RAKAZO_UPDATE_SERVICES=www");
    expect(prepare).toContain("SMTP_URL=");
    expect(prepare).toContain("EMAIL_FROM=");
  });

  it("deploys every compose file configured for the staging stack", () => {
    const deploy = read("infra/compose/deploy-main.sh");
    expect(deploy).toContain(`compose_file_list="\${RAKAZO_COMPOSE_FILE:-}"`);
    expect(deploy).toContain(`compose_args+=( -f "\${compose_file}" )`);
    expect(deploy).toContain("docker_command=(docker)");
    expect(deploy).toContain(`"\${compose_args[@]}" "$@"`);
  });

  it("can deploy a private repository without storing GitHub credentials on the host", () => {
    const workflow = read(".github/workflows/ci.yml");
    const deploy = read("infra/compose/deploy-main.sh");
    expect(workflow).toContain('git bundle create "$RUNNER_TEMP/taskilo-staging.bundle" HEAD');
    expect(workflow).toContain('dd if="$RUNNER_TEMP/taskilo-staging.bundle"');
    expect(deploy).toContain("RAKAZO_DEPLOY_FROM_STDIN:-false");
    expect(deploy).toContain(`git bundle verify "\${bundle_file}"`);
    expect(deploy).toContain(`git fetch --quiet "\${bundle_file}" HEAD`);
  });
});
