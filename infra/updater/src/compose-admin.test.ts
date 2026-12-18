import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const composeDir = resolve(import.meta.dirname, "../../compose");
function services(stack: string) {
  return parse(readFileSync(resolve(composeDir, `docker-compose.${stack}.yml`), "utf8"), {
    merge: true,
  }).services;
}

describe("private management deployment", () => {
  const { admin, api } = services("admin");
  it("requires one explicitly tagged API and admin image for both base stacks", () => {
    expect(admin.image).toContain("${RAKAZO_IMAGE_TAG:?");
    for (const base of ["images", "prod"]) {
      const image = services(base).api.image;
      expect(image.replace(/\$\{RAKAZO_IMAGE_TAG:-[^}]+\}/, "test-release")).toBe(
        admin.image.replace(/\$\{RAKAZO_IMAGE_TAG:\?[^}]+\}/, "test-release"),
      );
    }
  });

  it("keeps the admin proxy on loopback with the API's dedicated token", () => {
    expect(admin.ports).toEqual([
      expect.stringMatching(/^127\.0\.0\.1:\$\{TASKILO_ADMIN_PORT:-5174\}:5173$/),
    ]);
    expect(admin.environment.WEB_SURFACE).toBe("admin");
    expect(api.environment.ADMIN_DASHBOARD_PROXY_TOKEN).toMatch(
      /^\$\{ADMIN_DASHBOARD_PROXY_TOKEN:\?/,
    );
    expect(admin.environment.ADMIN_DASHBOARD_PROXY_TOKEN).toMatch(
      /^\$\{ADMIN_DASHBOARD_PROXY_TOKEN\}$/,
    );
  });

  it("keeps the Linux metrics collector private and free of host mounts", () => {
    const stack = services("management");
    const collector = stack["host-metrics"];
    expect(collector.networks).toEqual(["monitoring"]);
    expect(collector.ports).toBeUndefined();
    expect(collector.volumes).toBeUndefined();
    expect(collector.privileged).toBeFalsy();
    expect(collector.cap_drop).toEqual(["ALL"]);
  });
});
