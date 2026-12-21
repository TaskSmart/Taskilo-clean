import { expect, test } from "@playwright/test";
import { FAKE_VIDEO_BASE64 } from "@rakazo/adapters/test-media-assets";
import { captureScreenshot } from "./helpers/helpers";

for (const viewport of [
  { name: "desktop", width: 1440, height: 900, theme: "light" },
  { name: "narrow-dark", width: 390, height: 844, theme: "dark" },
]) {
  test(`protected video preview, playback and download (${viewport.name})`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    const remoteMedia: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "media" && /^https?:/.test(request.url()))
        remoteMedia.push(request.url());
    });
    await page.route("**/rpc/artifacts/get", (route) =>
      route.fulfill({
        json: {
          json: {
            id: "protected-video",
            botId: "video-bot",
            groupId: null,
            runId: "media-run",
            name: "Lighthouse.mp4",
            description: null,
            mimeType: "video/mp4",
            size: 1000,
            version: 1,
            rootArtifactId: null,
            createdAt: "2026-11-15T07:00:00.000Z",
            contentBase64: FAKE_VIDEO_BASE64,
          },
        },
      }),
    );
    await page.goto(`/e2e/fixtures/media-video.html?theme=${viewport.theme}`);
    const preview = page.getByRole("button", { name: "Preview Lighthouse.mp4" });
    await preview.click();
    const dialog = page.getByRole("dialog", { name: "Lighthouse.mp4" });
    const video = dialog.locator("video");
    await expect(video).toBeVisible();
    const videoBox = await video.boundingBox();
    const dialogBox = await dialog.boundingBox();
    expect(videoBox!.y + videoBox!.height).toBeLessThanOrEqual(dialogBox!.y + dialogBox!.height);

    await expect
      .poll(() => video.evaluate((node: HTMLVideoElement) => node.readyState))
      .toBeGreaterThanOrEqual(2);
    expect(
      await video.evaluate((node: HTMLVideoElement) => ({
        controls: node.controls,
        autoplay: node.autoplay,
        paused: node.paused,
        src: node.src.startsWith("blob:"),
      })),
    ).toEqual({ controls: true, autoplay: false, paused: true, src: true });
    await video.evaluate((node: HTMLVideoElement) => node.play());
    await expect
      .poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime))
      .toBeGreaterThan(0);
    await video.evaluate((node: HTMLVideoElement) => node.pause());
    await captureScreenshot(page, testInfo, `video-preview-${viewport.name}`);
    const downloadPromise = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download Lighthouse.mp4" }).click();
    expect((await downloadPromise).suggestedFilename()).toBe("Lighthouse.mp4");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(preview).toBeFocused();
    expect(remoteMedia).toEqual([]);
  });
}
