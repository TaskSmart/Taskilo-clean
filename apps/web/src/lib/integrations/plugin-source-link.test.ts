import { expect, it } from "vitest";
import { pluginSourceLink } from "./plugin-source-link";

it("keeps a plugin source on the repository host even before the preview resolves", () => {
  expect(pluginSourceLink("javascript:void(0)")).toBe("https://github.com");
  expect(pluginSourceLink("https://github.com.example.test/org/repo")).toBe("https://github.com");
  expect(pluginSourceLink("https://user@github.com/org/repo")).toBe("https://github.com");
});

it("links a plugin subdirectory to its resolved revision", () => {
  expect(pluginSourceLink("https://github.com/org/repo#skills/my skill", "abc")).toBe(
    "https://github.com/org/repo/tree/abc/skills/my%20skill",
  );
});
