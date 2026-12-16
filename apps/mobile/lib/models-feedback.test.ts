import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const mobileRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const screen = readFileSync(resolve(mobileRoot, "app/(settings)/model-connection.tsx"), "utf8");

function sliceBetween(source: string, start: string, end: string) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  expect(from).toBeGreaterThan(-1);
  expect(to).toBeGreaterThan(from);
  return source.slice(from, to);
}

const form = readFileSync(
  resolve(mobileRoot, "components/models/compatible-endpoint-form.tsx"),
  "utf8",
);
const settings = readFileSync(resolve(mobileRoot, "app/(settings)/model-settings.tsx"), "utf8");

describe("Models save feedback", () => {
  it("announces connection results and shows them beside the corresponding controls", () => {
    const publish = sliceBetween(screen, "function publishFeedback(", "function clearFeedback(");
    expect(publish).toContain("AccessibilityInfo.announceForAccessibility(message)");
    expect(screen).toMatch(/onPress=\{\(\) => void connectKey\(\)\}[^>]*\/>\s*\{feedback\}/);
    expect(screen).toMatch(
      /\{catalogConnectionControls\}\s*\{feedbackAnchor === "connection" \? feedback : null\}/,
    );
    expect(screen).toMatch(/\{catalogConnectionControls\}\s*\{feedback\}/);
    expect(screen).not.toContain("tokens.success");
    expect(screen).not.toContain("selected.billing");
  });
  it("keeps discovery failures and retry independent of connection feedback", () => {
    const probe = sliceBetween(form, "{probeError ? (", "{showAdvanced ?");
    expect(probe).toContain('accessibilityLiveRegion="polite"');
    expect(probe).toContain("{probeError}");
    expect(probe).toContain("onPress={onRetryProbe}");
    expect(screen).toContain("probeError={probeError}");
    expect(screen).toContain("onRetryProbe={discoverModels}");
  });
  it("clears endpoint feedback on edits and before disconnecting", () => {
    for (const fn of [
      "updateBaseUrl",
      "updateApiKey",
      "changeHeaderRows",
      "disconnectCredential",
    ]) {
      expect(sliceBetween(screen, `function ${fn}(`, "\n  }")).toContain("clearFeedback()");
    }
    expect(screen).toContain("<ConnectionForm key={requestId}");
  });
  it("clears a saved notice when editing or rejecting a limit", () => {
    expect(sliceBetween(settings, "function update(", "function save()")).toContain(
      "setNotice(null)",
    );
    expect(
      sliceBetween(settings, 'if (request.status === "invalid")', "change.run(request.settings)"),
    ).toMatch(/announce\(\{\s*error:/);
    expect(sliceBetween(settings, "function announce(", "const change = useSave")).toContain(
      "setNotice(next.notice ?? null)",
    );
  });
});
