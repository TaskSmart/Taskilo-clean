import { expect, it } from "vitest";
import { signInDestination } from "./sign-in-destination";

it.each(["/integrations/setup", "/admin/plugins"])(
  "preserves an explicitly supported post-sign-in destination: %s",
  (next) => {
    expect(signInDestination(next)).toBe(next);
  },
);
it.each([
  null,
  "https://evil.example/",
  "//evil.example/",
  "/admin/plugins?next=//evil.example",
  "/admin/plugins/../other",
  "/admin/plugins#token",
  "/unknown",
])("does not turn next into an arbitrary redirect: %s", (next) => {
  expect(signInDestination(next)).toBe("/app");
});
