import { expect, test } from "@playwright/test";
import { activeBotId, completeOnboarding, rpc, signup } from "./helpers/helpers";

test("a computer file survives upload, listing and download during takeover", async ({ page }) => {
  await signup(page, `workspace-${Date.now()}@rakazo.test`, "password12", "Workspace");
  await completeOnboarding(page);
  const botId = activeBotId(page);
  await rpc(page, "computer/boot", { botId });
  // The intro run may still hold the computer; control is granted once it finishes.
  await expect
    .poll(
      () =>
        rpc(page, "computer/takeover", { botId }).then(
          () => true,
          () => false,
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
  await rpc(page, "computer/uploadFile", {
    botId,
    path: "reports/q3.txt",
    contentBase64: Buffer.from("Q3 draft\n").toString("base64"),
  });
  const path = "reports/q3.txt";
  const entries = await rpc<{ path: string }[]>(page, "computer/files", { botId, path: "reports" });
  expect(entries.map((entry) => entry.path)).toContain(path);
  const downloaded = await rpc<{ contentBase64: string }>(page, "computer/downloadFile", {
    botId,
    path,
  });
  expect(Buffer.from(downloaded.contentBase64, "base64").toString("utf8")).toBe("Q3 draft\n");
  const releasedControl = await rpc<{
    controlLeaseId: string | null;
    controlRequestId: string | null;
  }>(page, "computer/status", { botId });
  await rpc(page, "computer/release", {
    botId,
    reason: "done",
    leaseId: releasedControl.controlLeaseId ?? undefined,
    requestId: releasedControl.controlRequestId ?? undefined,
  });
});
