import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import type { VoiceCredential } from "@rakazo/contracts";
import {
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  rpc,
  signup,
} from "./helpers/helpers";

// Opt in only against a disposable API configured to allow private endpoints.
// These fixtures return model/voice metadata; no recording or speech playback runs.
test.skip(
  process.env.TASKILO_COMPATIBLE_VOICE_ACCEPTANCE !== "1",
  "Requires disposable compatible voice acceptance setup",
);

for (const variant of ["desktop", "narrow-dark"] as const) {
  test(`compatible voice settings persist without exposing keys (${variant})`, async ({
    page,
  }, testInfo) => {
    const requests: Array<{
      path: string;
      authorization: string | undefined;
      target: number;
    }> = [];
    const servers: Server[] = [];
    async function speechServer(target: number) {
      const server = createServer((request, response) => {
        requests.push({
          path: request.url ?? "",
          authorization: request.headers.authorization,
          target,
        });
        response.setHeader("content-type", "application/json");
        if (request.url === "/v1/models")
          response.end(JSON.stringify({ data: [{ id: "kokoro" }] }));
        else if (request.url?.startsWith("/v1/audio/voices"))
          response.end(JSON.stringify({ voices: ["af_heart", "bf_emma"] }));
        else {
          response.statusCode = 404;
          response.end("{}");
        }
      });
      servers.push(server);
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    }
    try {
      const firstEndpoint = await speechServer(1);
      const secondEndpoint = await speechServer(2);
      if (variant === "narrow-dark") {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.emulateMedia({ colorScheme: "dark" });
      }
      await signup(
        page,
        `compatible-voice-${variant}-${Date.now()}@example.test`,
        "password12",
        "Compatible voice fixture",
      );
      await completeOnboarding(page);
      async function settings() {
        if (variant === "narrow-dark")
          await page.getByRole("button", { name: "Open navigation", exact: true }).click();
        const panel = await openUserSettings(page, "voice");
        if (variant === "narrow-dark")
          await panel
            .getByRole("combobox", { name: "Provider", exact: true })
            .selectOption("openai-compatible");
        else await panel.getByRole("button", { name: /OpenAI-compatible/ }).click();
        return panel;
      }
      let panel = await settings();
      await expect(panel.getByRole("button", { name: "Connect", exact: true })).toBeDisabled();
      await panel.getByLabel("Server URL", { exact: true }).fill(firstEndpoint);
      await panel.getByLabel("Speech model", { exact: true }).fill("kokoro");
      await panel.getByLabel("Transcription model", { exact: true }).fill("whisper-1");
      await panel.getByLabel("API key", { exact: true }).fill("fake-browser-speech-key");
      await panel.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(panel.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
      await expect(panel.getByLabel("API key", { exact: true })).toHaveValue("");
      expect(
        requests
          .filter((request) => request.target === 1)
          .every((request) => request.authorization === "Bearer fake-browser-speech-key"),
      ).toBe(true);
      const saved = await rpc<VoiceCredential[]>(page, "voice/credentials", {});
      expect(saved.find((row) => row.provider === "openai-compatible")).toMatchObject({
        endpoint: `${firstEndpoint}/v1`,
        ttsModel: "kokoro",
        sttModel: "whisper-1",
      });
      expect(JSON.stringify(saved)).not.toContain("fake-browser-speech-key");
      await page.reload();
      panel = await settings();
      await expect(panel.getByLabel("Server URL", { exact: true })).toHaveValue(
        `${firstEndpoint}/v1`,
      );
      await expect(panel.getByLabel("Transcription model", { exact: true })).toHaveValue(
        "whisper-1",
      );
      await expect(panel.getByLabel("API key", { exact: true })).toHaveAttribute(
        "type",
        "password",
      );
      const beforeReconnect = requests.length;
      await panel.getByRole("button", { name: "Save", exact: true }).click();
      await expect(panel.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
      expect(
        requests
          .slice(beforeReconnect)
          .some((request) => request.authorization === "Bearer fake-browser-speech-key"),
      ).toBe(true);
      await panel.getByLabel("Server URL", { exact: true }).fill(secondEndpoint);
      await panel.getByRole("button", { name: "Save", exact: true }).click();
      await expect(panel.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
      expect(requests.some((request) => request.target === 2)).toBe(true);
      expect(
        requests
          .filter((request) => request.target === 2)
          .every((request) => request.authorization === undefined),
      ).toBe(true);
      await panel.getByLabel("Transcription model", { exact: true }).scrollIntoViewIfNeeded();
      expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
      await captureScreenshot(page, testInfo, `compatible-voice-${variant}`);
      expect(
        requests.every(
          (request) => !request.path.includes("speech") && !request.path.includes("transcriptions"),
        ),
      ).toBe(true);
    } finally {
      await Promise.all(
        servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
      );
    }
  });
}
