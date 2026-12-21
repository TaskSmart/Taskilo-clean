import { describe, expect, it, vi } from "vitest";

import { rpc } from "../api/api";

import {
  artifactThreadTarget,
  getArtifactById,
  listArtifactVersions,
  matchesArtifactQuery,
  removeArtifact,
} from "./artifacts";

vi.mock("expo-file-system", () => ({ File: class {}, Paths: {} }));

it("keeps captured artifact reads and mutations in the selected request scope", async () => {
  const requestContext = {
    apiBase: "https://api.example.test",
    headers: { "x-rakazo-space-id": "space-a" },
    sessionGeneration: 1,
  };
  await listArtifactVersions("family", requestContext);
  expect(rpc).toHaveBeenLastCalledWith(
    "artifacts/listVersions",
    { familyId: "family" },
    { requestContext, skipSpaceAuthRecovery: true },
  );
  await getArtifactById("version", requestContext);
  expect(rpc).toHaveBeenLastCalledWith(
    "artifacts/getById",
    { artifactId: "version" },
    { requestContext, skipSpaceAuthRecovery: true, timeoutMs: 120000 },
  );
  await removeArtifact("family", requestContext);
  expect(rpc).toHaveBeenLastCalledWith(
    "artifacts/remove",
    { artifactId: "family" },
    { requestContext, skipSpaceAuthRecovery: true },
  );
});

import { artifactTypeLabel } from "@rakazo/core";

describe("artifactTypeLabel", () => {
  it("labels the well-known artifact mime types", () => {
    expect(artifactTypeLabel("text/html")).toBe("HTML");
    expect(artifactTypeLabel("text/markdown")).toBe("MD");
    expect(artifactTypeLabel("application/pdf")).toBe("PDF");
  });
  it("falls back to the subtype for anything else", () => {
    expect(artifactTypeLabel("image/png")).toBe("PNG");
    expect(artifactTypeLabel("application/json")).toBe("JSON");
  });
});

vi.mock("../api/api", () => ({ rpc: vi.fn() }));

describe("matchesArtifactQuery", () => {
  const item = { name: "Landing page draft.html", description: "Hero + pricing section" };
  it("matches an empty query", () => {
    expect(matchesArtifactQuery(item, "")).toBe(true);
    expect(matchesArtifactQuery(item, "   ")).toBe(true);
  });
  it("matches case-insensitively against the name or description", () => {
    expect(matchesArtifactQuery(item, "LANDING")).toBe(true);
    expect(matchesArtifactQuery(item, "pricing")).toBe(true);
    expect(matchesArtifactQuery(item, "nope")).toBe(false);
  });
  it("handles a null description", () => {
    expect(matchesArtifactQuery({ name: "Notes.md", description: null }, "notes")).toBe(true);
    expect(matchesArtifactQuery({ name: "Notes.md", description: null }, "hero")).toBe(false);
  });
});

describe("artifactThreadTarget", () => {
  it("points at the bot or the group the artifact belongs to", () => {
    expect(artifactThreadTarget({ botId: "bot-1", groupId: null })).toEqual({ botId: "bot-1" });
    expect(artifactThreadTarget({ botId: null, groupId: "group-1" })).toEqual({
      groupId: "group-1",
    });
  });
  it("prefers the group when both are set, and has no target when neither is", () => {
    expect(artifactThreadTarget({ botId: "bot-1", groupId: "group-1" })).toEqual({
      groupId: "group-1",
    });
    expect(artifactThreadTarget({ botId: null, groupId: null })).toBeNull();
  });
});
