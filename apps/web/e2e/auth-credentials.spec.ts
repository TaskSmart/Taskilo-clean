import { expect, test } from "@playwright/test";
import { captureScreenshot } from "./helpers/helpers";

test.skip(
  process.env.TASKILO_AUTH_ACCEPTANCE !== "1",
  "Requires the isolated test:auth:server harness",
);

test("signs up and signs back in through the authentication chooser", async ({
  page,
}, testInfo) => {
  const origin = new URL(test.info().project.use.baseURL as string).origin;
  const email = `signup-${Date.now()}@example.test`;
  const password = "disposable-test-password12";
  await page.addInitScript(() => {
    Object.defineProperty(PublicKeyCredential, "isUserVerifyingPlatformAuthenticatorAvailable", {
      value: async () => true,
    });
  });
  await page.goto("/sign-in");
  for (const method of ["Google", "Apple", "email", "passkey"]) {
    await expect(
      page.getByRole("button", { name: `Continue with ${method}`, exact: true }),
    ).toBeVisible();
  }
  await captureScreenshot(page, testInfo, "taskilo-sign-in-choices");

  await page.getByRole("link", { name: "Sign up", exact: true }).click();
  await expect(page).toHaveURL(/\/sign-up$/);
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Apple" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with passkey" })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "taskilo-sign-up-choices");
  await page.getByRole("button", { name: "Continue with email" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Taskilo acceptance");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page).toHaveURL(/\/onboarding/);
  const signup = await (await page.request.get("/api/auth/get-session")).json();
  expect(signup.user.email).toBe(email);

  await page.request.post("/api/auth/sign-out", { headers: { origin }, data: {} });
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Continue with email" }).click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/app/);
  const session = await (await page.request.get("/api/auth/get-session")).json();
  expect(session.user.id).toBe(signup.user.id);
});

test("Google and Apple buttons open their configured authorization flows", async ({ page }) => {
  const origin = new URL(test.info().project.use.baseURL as string).origin;
  for (const [provider, name, authorizationOrigin] of [
    ["google", "Google", "https://accounts.google.com"],
    ["apple", "Apple", "https://appleid.apple.com"],
  ]) {
    await page.route(`${authorizationOrigin}/**`, (route) => route.fulfill({ status: 204 }));
    await page.goto("/sign-in");
    const [request] = await Promise.all([
      page.waitForRequest((request) => new URL(request.url()).origin === authorizationOrigin),
      page.getByRole("button", { name: `Continue with ${name}`, exact: true }).click(),
    ]);
    const authorization = new URL(request.url());
    expect(authorization.searchParams.get("redirect_uri")).toBe(
      `${origin}/api/auth/callback/${provider}`,
    );
    expect(authorization.searchParams.get("state")).toBeTruthy();
  }
});

test("registers a passkey, signs in with it, and isolates another account's keys", async ({
  page,
  browser,
}) => {
  const origin = new URL(test.info().project.use.baseURL as string).origin;
  const email = `passkey-${Date.now()}@example.test`;
  await page.addInitScript(() => {
    Object.defineProperty(PublicKeyCredential, "isConditionalMediationAvailable", {
      value: async () => false,
    });
  });
  const client = await page.context().newCDPSession(page);
  await client.send("WebAuthn.enable");
  await client.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const signup = await page.request.post("/api/auth/sign-up/email", {
    headers: { origin },
    data: { email, password: "disposable-test-password12", name: "Passkey acceptance" },
  });
  expect(signup.ok()).toBe(true);
  await page.goto("/sign-in");
  const registration = await page.evaluate(async () => {
    const moduleUrl = "/src/lib/auth/auth.ts";
    const { authClient } = await import(moduleUrl);
    return authClient.passkey.addPasskey({ name: "Acceptance passkey" });
  });
  expect(registration.error).toBeFalsy();
  const keys = await (await page.request.get("/api/auth/passkey/list-user-passkeys")).json();
  expect(keys).toHaveLength(1);
  expect(keys[0].name).toBe("Acceptance passkey");
  const other = await browser.newContext();
  try {
    expect(
      (
        await other.request.post(`${origin}/api/auth/sign-up/email`, {
          headers: { origin },
          data: {
            email: `other-${Date.now()}@example.test`,
            password: "disposable-test-password12",
            name: "Other account",
          },
        })
      ).ok(),
    ).toBe(true);
    expect(
      (await (await other.request.get(`${origin}/api/auth/get-session`)).json()).user.email,
    ).not.toBe(email);
    for (const path of ["update-passkey", "delete-passkey"]) {
      const response = await other.request.post(`${origin}/api/auth/passkey/${path}`, {
        headers: { origin },
        data: { id: keys[0].id, name: "Unauthorized rename" },
      });
      expect(response.status()).toBe(401);
    }
  } finally {
    await other.close();
  }
  await page.request.post("/api/auth/sign-out", { headers: { origin }, data: {} });
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Continue with passkey", exact: true }).click();
  await expect(page).toHaveURL(/\/app/);
  const session = await (await page.request.get("/api/auth/get-session")).json();
  expect(session.user.email).toBe(email);
});

test("signs in through the emailed code form without a password", async ({ page }) => {
  const origin = new URL(test.info().project.use.baseURL as string).origin;
  const email = `code-${Date.now()}@example.test`;
  expect(
    (
      await page.request.post("/api/auth/sign-up/email", {
        headers: { origin },
        data: { email, password: "disposable-test-password12", name: "Code acceptance" },
      })
    ).ok(),
  ).toBe(true);
  await page.request.post("/api/auth/sign-out", { headers: { origin }, data: {} });
  await page.goto("/sign-in");
  await page.getByRole("button", { name: /^Continue with email/ }).click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  const emails: { to: string; text: string }[] = await (
    await page.request.get("/api/test/emails")
  ).json();
  const code = emails
    .filter((message) => message.to === email)
    .at(-1)
    ?.text.match(/\b[0-9]{6}\b/)?.[0];
  expect(code).toMatch(/^[0-9]{6}$/);
  await page.getByLabel("Code", { exact: true }).fill(code!);
  await expect(page).toHaveURL(/\/app/);
  const session = await (await page.request.get("/api/auth/get-session")).json();
  expect(session.user.email).toBe(email);
  expect(session.user.emailVerified).toBe(true);
});

test("reserves only five concurrent password-confirmation attempts in PostgreSQL", async ({
  request,
}) => {
  const origin = new URL(test.info().project.use.baseURL as string).origin;
  const headers = { origin };
  const password = "disposable-test-password12";
  const signup = await request.post("/api/auth/sign-up/email", {
    headers,
    data: {
      email: `confirm-${Date.now()}@example.test`,
      password,
      name: "Confirmation acceptance",
    },
  });
  expect(signup.ok()).toBe(true);
  const guesses = await Promise.all(
    Array.from({ length: 12 }, () =>
      request
        .post("/api/auth/confirm-identity", { headers, data: { password: "incorrect-password12" } })
        .then((response) => response.status()),
    ),
  );
  expect(guesses.filter((status) => status === 400)).toHaveLength(5);
  expect(guesses.filter((status) => status === 429)).toHaveLength(7);
  expect(
    (await request.post("/api/auth/confirm-identity", { headers, data: { password } })).status(),
  ).toBe(429);
});
