import { rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeEmailCopyDir } from "./email-copy/email-copy.test-support.js";
import {
  emailLocale,
  integrationClaimConfirmEmail,
  pluginSubmissionAdminEmail,
  pluginSubmissionReceivedEmail,
  pluginSubmissionReviewedEmail,
} from "./plugin-submission-email.js";

let copyDir: string;
beforeEach(() => {
  copyDir = writeEmailCopyDir(
    Object.fromEntries(
      [
        "plugin-received",
        "integration-claim",
        "plugin-admin",
        "claim-admin",
        "plugin-approved",
        "plugin-rejected",
        "claim-approved",
        "claim-rejected",
      ].map((id) => [id, true]),
    ),
  );
  vi.stubEnv("EMAIL_COPY_DIR", copyDir);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(copyDir, { recursive: true, force: true });
});

describe("marketplace notification messages", () => {
  it("prefers saved locale, then the highest supported browser quality", () => {
    expect(emailLocale("zh-Hant-HK", new Headers({ "accept-language": "fr" }))).toBe("zh-TW");
    expect(
      emailLocale(null, new Headers({ "accept-language": "xx;q=1, fr;q=0.4, de;q=0.8, ja;q=0" })),
    ).toBe("de");
    expect(
      emailLocale(null, new Headers({ "accept-language": "*, de;q=bad, fr;q=0, xx;q=1" })),
    ).toBe("en");
    expect(emailLocale(null, new Headers({ "accept-language": "iw-IL" }))).toBe("he");
  });
  it("leaves notification delivery off when deployment copy is missing", async () => {
    vi.stubEnv("EMAIL_COPY_DIR", "");
    expect(await pluginSubmissionReceivedEmail("author@example.test")).toBeNull();
  });
  it("keeps anonymous receipts generic and escapes links", async () => {
    const receipt = await integrationClaimConfirmEmail(
      "author@example.test",
      "https://app.example.test/confirm?token=abc&other=def",
    );
    expect(receipt!.html).toContain("token=abc&amp;other=def");
    expect(receipt!.text).toContain("Test body");
    expect(receipt!.text).not.toContain("author@example.test");
  });
  it("escapes approved reviewer content and strips subject control characters", async () => {
    const row = {
      email: "author@example.test",
      name: "<img src=x>\r\nBcc: victim@example.test",
      status: "rejected" as const,
      reason: '<script>alert("fixture")</script>',
      claim: true,
    };
    const message = await pluginSubmissionReviewedEmail(row, "he");
    expect(message!.html).toContain('dir="rtl"');
    expect(message!.html).toContain("&lt;img src=x&gt;");
    expect(message!.html).not.toContain("<script>");
    expect(message!.subject).not.toMatch(/[\r\n]/);
    const admin = await pluginSubmissionAdminEmail(
      "owner@example.test",
      { ...row, source: "https://github.com/example/notes", claim: null },
      "https://app.example.test/admin/plugins",
    );
    expect(admin!.html).not.toContain("<img");
    expect(admin!.subject).not.toMatch(/[\r\n]/);
  });
});
