import { expect, it } from "vitest";
import { appContract } from "../rpc/app-contract.js";

it("accepts recognized category restrictions but can never allow a whole category", () => {
  const schema = appContract.approvalRules.set["~orpc"].inputSchema;
  if (!schema) throw new Error("missing input schema");
  const rule = { matchKind: "category", matchValue: "email", effect: "require_approval" };
  expect(schema.safeParse(rule).success).toBe(true);
  expect(schema.safeParse({ ...rule, matchValue: "purchase", effect: "deny" }).success).toBe(true);
  expect(schema.safeParse({ ...rule, effect: "always_allow" }).success).toBe(false);
});

it("accepts explicit ask rules and trims their target", () => {
  const schema = appContract.approvalRules.set["~orpc"].inputSchema;
  if (!schema) throw new Error("missing input schema");
  const rule = {
    scope: "account",
    effect: "require_approval",
    matchKind: "tool",
    matchValue: " write_file ",
  };
  expect(schema.parse(rule).matchValue).toBe("write_file");
  expect(schema.safeParse({ ...rule, matchValue: " " }).success).toBe(false);
  expect(schema.safeParse({ ...rule, matchKind: "category" }).success).toBe(false);
});
