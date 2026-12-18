import { describe, expect, it } from "vitest";
import { findUseCase, recommendUseCases, relatedUseCases, TASKILO_USE_CASES } from "./use-cases";

describe("Taskilo use cases", () => {
  it("uses unique slugs and complete actionable records", () => {
    const slugs = TASKILO_USE_CASES.map((item) => item.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const item of TASKILO_USE_CASES) {
      expect(item.steps).toHaveLength(4);
      expect(item.permissions.length).toBeGreaterThan(0);
      expect(item.companionId).toMatch(/^[a-z]+$/);
      expect(item.companionId).toMatch(/^[a-z]+$/);
      expect(item.starterInstruction.length).toBeGreaterThan(80);
      expect(item.reviewed).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("finds a use case by slug", () => {
    expect(findUseCase("software-bug-triage")?.companion).toBe("Coding Agent");
    expect(findUseCase("missing")).toBeUndefined();
  });

  it.each([
    ["clean up my Gmail and draft replies", "ai-inbox-manager"],
    ["use Codex to reproduce a bug in my repository", "software-bug-triage"],
    ["match receipts with QuickBooks expenses", "ai-expense-reconciliation"],
    ["screen applicants in Greenhouse", "ai-candidate-screening"],
  ])("matches %s", (query, expectedSlug) => {
    expect(recommendUseCases(query, TASKILO_USE_CASES, 1)[0]?.slug).toBe(expectedSlug);
  });

  it("returns stable defaults and related records without repeating the current item", () => {
    expect(recommendUseCases("", TASKILO_USE_CASES, 2)).toEqual(TASKILO_USE_CASES.slice(0, 2));
    const current = TASKILO_USE_CASES[0]!;
    expect(relatedUseCases(current)).not.toContainEqual(current);
  });
});
