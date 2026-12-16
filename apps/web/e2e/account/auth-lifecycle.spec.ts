import type { Request } from "@playwright/test";

import { expect, test } from "@playwright/test";

import { captureScreenshot, completeOnboarding, openEmailSignIn, signup } from "../helpers/helpers";

for (const mode of ["sign-in", "sign-up", "sso-only"] as const) {
  test(`SSO is ${mode === "sso-only" ? "the only option" : "offered with email"} on ${mode}`, async ({
    page,
  }, testInfo) => {
    await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: null }));
    await page.route("**/api/auth/capabilities", (route) =>
      route.fulfill({
        json: {
          passwordAuth: mode !== "sso-only",
          sso: { name: "Example", availability: "available" },
          passwordReset: false,
          resetUrl: null,
        },
      }),
    );
    await page.goto(mode === "sign-up" ? "/sign-up" : "/sign-in");
    const sso = page.getByRole("button", { name: "Continue with Example" });
    await expect(sso).toBeVisible();
    if (mode === "sso-only") {
      await expect(page.getByLabel("Email", { exact: true })).toHaveCount(0);
      await expect(sso).toHaveClass(/w-full/);
    } else {
      const email = page.getByRole("button", { name: "Continue with email" });
      await expect(email).toBeVisible();
      await expect(sso).toHaveClass(/\bborder-border\b/);
      await expect(email).toHaveClass(/\bborder-border\b/);
      const emailBounds = await email.boundingBox();
      const ssoBounds = await sso.boundingBox();
      expect(emailBounds!.y).toBeGreaterThan(ssoBounds!.y + ssoBounds!.height);
      await email.click();
      await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
      await expect(page.locator('button[type="submit"]')).toBeVisible();
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await expect(sso).toBeVisible();
    }
    await captureScreenshot(page, testInfo, `auth-${mode}-sso`);
  });
}

test(
  "sign-up stays blank until session and sign-in options are ready",
  { tag: "@nightly" },
  async ({ page }, testInfo) => {
    let releaseSession = () => {};
    let releaseCapabilities = () => {};
    const sessionReady = new Promise<void>((resolve) => {
      releaseSession = resolve;
    });
    const capabilitiesReady = new Promise<void>((resolve) => {
      releaseCapabilities = resolve;
    });
    await page.route("**/api/auth/get-session**", async (route) => {
      await sessionReady;
      await route.fulfill({ json: null });
    });
    await page.route("**/api/auth/capabilities", async (route) => {
      await capabilitiesReady;
      await route.fulfill({
        json: { passwordAuth: true, sso: null, passwordReset: false, resetUrl: null },
      });
    });
    await page.goto("/sign-up");
    await expect(page.locator('[data-rakazo-app-state="session-pending"]')).toBeVisible();
    await expect(page.locator("#root")).toHaveText("");
    await captureScreenshot(page, testInfo, "signup-session-pending");
    const capabilitiesRequested = page.waitForRequest("**/api/auth/capabilities");
    releaseSession();
    await capabilitiesRequested;
    await expect(page.locator('[data-rakazo-app-state="ready"]')).toBeVisible();
    await expect(page.locator("#root")).toHaveText("");
    await captureScreenshot(page, testInfo, "signup-options-pending");
    releaseCapabilities();
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
    await captureScreenshot(page, testInfo, "signup-ready");
  },
);

test("signup suggests a fix for a mistyped email domain", async ({ page }, testInfo) => {
  let signups = 0;
  await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: null }));
  await page.route("**/api/auth/capabilities", (route) =>
    route.fulfill({
      json: { passwordAuth: true, sso: null, passwordReset: false, resetUrl: null },
    }),
  );
  await page.route("**/api/auth/sign-up/email", (route) => {
    signups += 1;
    return route.fulfill({
      json: { token: null, user: { id: "pending-user", emailVerified: false } },
    });
  });
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Typo User");
  await page.getByLabel("Email").fill("typo@gmial.com");
  await page.getByLabel("Password", { exact: true }).fill("password12");
  await page.getByLabel("Confirm password", { exact: true }).fill("password12");
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  const fix = page.getByRole("button", { name: "typo@gmail.com" });
  await expect(fix).toBeVisible();
  expect(signups).toBe(0);
  await captureScreenshot(page, testInfo, "signup-email-typo");
  await fix.click();
  await expect(page.getByLabel("Email")).toHaveValue("typo@gmail.com");
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  expect(signups).toBe(1);
});

test("password signup shows strength and requires an exact match", async ({ page }, testInfo) => {
  await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: null }));
  await page.route("**/api/auth/capabilities", (route) =>
    route.fulfill({
      json: {
        passwordAuth: true,
        sso: null,
        emailCode: true,
        passwordReset: false,
        resetUrl: null,
      },
    }),
  );
  await page.goto("/sign-up");
  const password = page.getByLabel("Password", { exact: true });
  const confirmation = page.getByLabel("Confirm password", { exact: true });
  const create = page.getByRole("button", { name: "Create account", exact: true });
  await expect(confirmation).toHaveCount(0);
  await password.fill("short");
  await expect(page.getByText("Weak", { exact: true })).toBeVisible();
  await password.fill("Fog&Maple7");
  await expect(page.getByText("Medium", { exact: true })).toBeVisible();
  await expect(create).toBeDisabled();
  await confirmation.fill("Fog&Maple7");
  await expect(page.getByText("Passwords match")).toBeVisible();
  await expect(create).toBeEnabled();
  await password.fill("jasmine velvet orchard");
  await expect(page.getByText("Strong", { exact: true })).toBeVisible();
  await expect(page.getByText("Passwords do not match")).toBeVisible();
  await expect(create).toBeDisabled();
  await confirmation.fill("jasmine velvet orchard");
  await expect(create).toBeEnabled();
  await captureScreenshot(page, testInfo, "signup-password-feedback");
  await password.clear();
  await expect(confirmation).toHaveCount(0);
});

test("restricted signup waits for mailbox verification", async ({ page }, testInfo) => {
  await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: null }));
  await page.route("**/api/auth/capabilities", (route) =>
    route.fulfill({
      json: { passwordAuth: true, sso: null, passwordReset: false, resetUrl: null },
    }),
  );
  await page.route("**/api/auth/sign-up/email", (route) =>
    route.fulfill({
      json: { token: null, user: { id: "pending-user", emailVerified: false } },
    }),
  );
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Pending User");
  await page.getByLabel("Email").fill("pending@example.test");
  await page.getByLabel("Password", { exact: true }).fill("password12");
  await page.getByLabel("Confirm password", { exact: true }).fill("password12");
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await expect(page).toHaveURL(/\/sign-up\?verify=email$/);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await captureScreenshot(page, testInfo, "signup-verification-required");
  await page.getByRole("link", { name: "Back to sign in" }).click();
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
});

test("signed-out welcome fits a narrow phone and offers sign in", async ({ page }, testInfo) => {
  await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: null }));
  await page.route("**/api/auth/capabilities", (route) =>
    route.fulfill({
      json: { passwordAuth: true, sso: null, passwordReset: false, resetUrl: null },
    }),
  );
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Taskilo", exact: true, level: 1 })).toBeVisible();
  await expect(main.getByRole("link", { name: "Create an account", exact: true })).toBeVisible();
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 320);
  await captureScreenshot(page, testInfo, "logged-out-welcome-phone");
  await page.setViewportSize({ width: 1280, height: 800 });
  await captureScreenshot(page, testInfo, "logged-out-welcome-desktop");
  await main.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
});

test(
  "a new visitor can create an account from welcome and switch to sign-in",
  { tag: "@nightly" },
  async ({ page }, testInfo) => {
    await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: null }));
    await page.route("**/api/auth/capabilities", (route) =>
      route.fulfill({
        json: { passwordAuth: true, sso: null, passwordReset: false, resetUrl: null },
      }),
    );
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/");
    await page.getByRole("link", { name: "Create an account", exact: true }).click();
    await expect(page).toHaveURL(/\/sign-up$/);
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 320);
    await captureScreenshot(page, testInfo, "logged-out-sign-up-phone");
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  },
);

test("a deactivated account's sign-in says so", async ({ page }, testInfo) => {
  await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: null }));
  // Where a refused SSO sign-in lands; password and code sign-in show the same text.
  await page.goto("/sign-in?error=ACCOUNT_DEACTIVATED");
  await expect(page.getByText("This account is deactivated")).toBeVisible();
  await captureScreenshot(page, testInfo, "sign-in-account-deactivated");
});

test("welcome offers sign-in when registration is closed", async ({ page }, testInfo) => {
  await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: null }));
  await page.route("**/api/auth/capabilities", (route) =>
    route.fulfill({
      json: {
        passwordAuth: true,
        sso: null,
        passwordReset: false,
        resetUrl: null,
        registrationOpen: false,
      },
    }),
  );
  await page.goto("/");
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByRole("link", { name: "Create an account", exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "local-account-sign-in");
  await page.goto("/sign-up/email?next=%2Fintegrations%2Fsetup");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fintegrations%2Fsetup$/);
});

test("an unknown page offers a way home", async ({ page }, testInfo) => {
  await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: null }));
  await page.goto("/no-such-page");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await captureScreenshot(page, testInfo, "not-found");
  await page.getByRole("link", { name: "Go home" }).click();
  await expect(page).toHaveURL(/\/welcome$/);
});

test("logout protects bot deep links and sign-in restores the session", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();

  const email = `auth-lifecycle-${stamp}@rakazo.test`;

  const password = "password12";

  const userName = "Auth Lifecycle";

  await page.goto("/sign-up");

  await openEmailSignIn(page);

  await expect(page.getByLabel("Name")).toHaveAttribute("autocomplete", "name");

  await expect(page.getByLabel("Email")).toHaveAttribute("autocomplete", "username");

  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
    "autocomplete",
    "new-password",
  );

  await signup(page, email, password, userName);

  await completeOnboarding(page);

  await page.waitForURL(/\/app\/[^/]+$/);

  const protectedBotPath = new URL(page.url()).pathname;

  await expect(page.getByPlaceholder("Message Chief")).toBeVisible();

  await page.getByRole("button", { name: new RegExp(userName, "i") }).click();

  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();

  await expect(page.getByRole("button", { name: "Usage", exact: true })).toBeVisible();

  await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();

  await expect(
    page
      .locator('[data-slot="popover-content"]')
      .getByRole("button", { name: "Models", exact: true }),
  ).toHaveCount(0);

  await expect(
    page
      .locator('[data-slot="popover-content"]')
      .getByRole("button", { name: "Memory", exact: true }),
  ).toHaveCount(0);

  await expect(
    page
      .locator('[data-slot="popover-content"]')
      .getByRole("button", { name: "Voice", exact: true }),
  ).toHaveCount(0);

  await captureScreenshot(page, testInfo, "36-account-menu");

  await page.route("**/api/auth/sign-out", (route) => route.fulfill({ status: 500, body: "" }), {
    times: 1,
  });

  await page.getByRole("button", { name: "Log out" }).click();

  await expect(
    page.getByRole("alert").filter({ hasText: "Could not log out. Try again." }),
  ).toBeVisible();

  await expect(page.getByPlaceholder("Message Chief")).toBeVisible();

  await captureScreenshot(page, testInfo, "37-logged-out-welcome");

  await page.goto(protectedBotPath);

  await page.unroute("**/api/auth/sign-out");

  const pageErrors: string[] = [];

  page.on("pageerror", (error) => pageErrors.push(error.message));

  // Sign-out usually overlaps a bot refresh that the server rejects; wait for every
  // refresh that started so an unhandled rejection would surface before the assertion.
  const refreshes: Promise<unknown>[] = [];

  const trackRefresh = (request: Request) => {
    if (request.url().includes("/rpc/spaces/list")) refreshes.push(request.response());
  };

  page.on("request", trackRefresh);

  await page.getByRole("button", { name: "Log out" }).click();

  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();

  page.off("request", trackRefresh);

  await Promise.all(refreshes);

  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 250)));

  expect(pageErrors).toEqual([]);

  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in$/);

  await captureScreenshot(page, testInfo, "38-protected-deep-link-sign-in");

  const isProtectedSignIn = (url: URL) =>
    url.pathname === "/sign-in" && url.searchParams.get("next") === protectedBotPath;

  await page.goto(protectedBotPath);

  await expect(page).toHaveURL(isProtectedSignIn);

  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();

  await expect(page.getByText("Chief", { exact: true })).toHaveCount(0);

  await expect(page.getByText(userName, { exact: true })).toHaveCount(0);

  await openEmailSignIn(page);

  await expect(page.getByLabel("Email")).toHaveAttribute("autocomplete", "username");

  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
    "autocomplete",
    "current-password",
  );

  await captureScreenshot(page, testInfo, "39-invalid-credentials");

  await page.getByPlaceholder("Your email address").fill(email);

  await page.getByPlaceholder("Password").fill("wrong-password12");

  await page.getByRole("button", { name: "Continue with email" }).click();

  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  await expect(
    page
      .locator("form")
      .getByText(/invalid email or password|invalid credentials|incorrect password/i),
  ).toBeVisible();

  await expect(page).toHaveURL(isProtectedSignIn);

  await captureScreenshot(page, testInfo, "40-restored-auth-session");

  await page.getByPlaceholder("Password").fill(password);

  await page.getByRole("button", { name: "Continue with email" }).click();

  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  await page.waitForURL((url) => url.pathname === protectedBotPath, {
    timeout: 20000,
  });

  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();

  const composer = page.getByRole("combobox", { name: "Message Chief" });

  await expect(composer).toHaveAttribute("name", "chat-message");

  await expect(composer).toHaveAttribute("autocomplete", "off");

  await expect(composer).toHaveAttribute("aria-label", "Message Chief");

  await expect(page.getByRole("button", { name: new RegExp(userName, "i") })).toBeVisible();

  await composer.fill("line one");

  const heightBeforeNewline = await composer.evaluate((el) => el.getBoundingClientRect().height);

  await composer.press("Shift+Enter");

  await composer.type("line two");

  await expect(composer).toHaveValue("line one\nline two");

  const heightWithNewline = await composer.evaluate((el) => el.getBoundingClientRect().height);

  expect(heightWithNewline).toBeGreaterThan(heightBeforeNewline);

  await composer.press("Enter");

  const multilineMessage = page
    .getByTestId("transcript")
    .getByText("line one\nline two", { exact: true });

  await expect(multilineMessage).toBeVisible();

  await expect(multilineMessage).toHaveCSS("white-space", "pre-wrap");

  const message = "Fake composer regression check.";

  await composer.fill(message);

  // The transcript is optimistic; wait for the previous send to finish before
  // testing Enter again, just as the enabled Send control requires.
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled();

  await captureScreenshot(page, testInfo, "40-restored-auth-session");

  await composer.press("Enter");

  await expect(composer).toHaveValue("");

  // Scope to the transcript: the sidebar activity row can echo the same text.
  await expect(page.getByTestId("transcript").getByText(message, { exact: true })).toBeVisible();
});

test("changes and recovers an email password", async ({ page }, testInfo) => {
  const stamp = Date.now();
  const email = `password-recovery-${stamp}@rakazo.test`;
  const originalPassword = "password12";
  const changedPassword = "changed-password12";
  const resetPassword = "reset-password12";
  const userName = "Password Recovery";
  await signup(page, email, originalPassword, userName);
  await completeOnboarding(page);
  await page.waitForURL(/\/app\/[^/]+$/);
  await page.getByTestId("sidebar-search-trigger").click();
  await expect(page.getByTestId("sidebar-search").locator("input")).toHaveAttribute(
    "autocomplete",
    "off",
  );
  await expect(page.getByTestId("sidebar-search").locator("input")).toHaveAttribute(
    "name",
    "sidebar-search",
  );
  await page.getByTestId("user-menu-trigger").click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByTestId("user-settings");
  await expect(settings).toBeVisible();
  await settings.getByRole("button", { name: "Change password", exact: true }).click();
  await expect(settings.locator('input[name="username"]')).toHaveAttribute(
    "autocomplete",
    "username",
  );
  await expect(settings.locator('input[name="username"]')).toHaveValue(email);
  await expect(settings.getByLabel("Current password")).toHaveAttribute(
    "autocomplete",
    "current-password",
  );
  await expect(settings.getByLabel("New password")).toHaveAttribute("autocomplete", "new-password");
  await expect(settings.getByLabel("Confirm password")).toHaveAttribute(
    "autocomplete",
    "new-password",
  );
  await settings.getByLabel("Current password").fill(originalPassword);
  await settings.getByLabel("New password").fill(changedPassword);
  await settings.getByLabel("Confirm password").fill(changedPassword);
  await settings
    .locator("form")
    .filter({ has: settings.page().getByLabel("Current password") })
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await expect(settings.getByText("Password updated")).toBeVisible();
  await captureScreenshot(page, testInfo, "41-password-changed");
  await settings.getByRole("button", { name: "Close user settings" }).click();
  await page.getByRole("button", { name: new RegExp(userName, "i") }).click();
  await page.getByRole("button", { name: "Log out" }).click();
  await openEmailSignIn(page);
  await expect(page.getByRole("link", { name: "Forgot password?" })).toBeVisible();
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reset your password" })).not.toBeVisible();
  await captureScreenshot(page, testInfo, "42-password-reset-requested");
  const emailApi = process.env.API_URL ?? "http://127.0.0.1:3110";
  await expect
    .poll(async () => {
      const response = await page.request.get(`${emailApi}/__e2e/emails`);
      return ((await response.json()) as unknown[]).length;
    })
    .toBeGreaterThan(0);
  const messagesResponse = await page.request.get(`${emailApi}/__e2e/emails`);
  expect(messagesResponse.headers()["cache-control"]).toBe("no-store");
  const messages = (await messagesResponse.json()) as Array<{
    text: string;
  }>;
  const resetUrl = messages.at(-1)?.text.match(/https?:\/\/\S+/)?.[0];
  expect(resetUrl).toBeTruthy();
  await page.goto(resetUrl!);
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await page.getByLabel("New password").fill(resetPassword);
  await page.getByLabel("Confirm password").fill(resetPassword);
  await page.getByRole("button", { name: "Reset password" }).click();
  await expect(page.getByText("Password updated")).toBeVisible();
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(resetPassword);
  await page.getByRole("button", { name: "Continue with email" }).click();
  await page.waitForURL(/\/app(?:\/|$)/);
});

test("password-off account settings hide password changes and retain password deletion", async ({
  page,
}, testInfo) => {
  await signup(page, `password-off-${Date.now()}@rakazo.test`, "password12", "Password Off");
  await completeOnboarding(page);
  await page.waitForURL(/\/app\/[^/]+$/);
  await page.route("**/api/auth/account-security", (route) =>
    route.fulfill({
      json: {
        hasPassword: true,
        passwordChangeEnabled: false,
        freshOidcAuth: false,
        ssoLinked: true,
        emailDeletion: true,
        sso: { name: "Example" },
      },
    }),
  );
  await page.getByTestId("user-menu-trigger").click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByTestId("user-settings");
  await expect(settings).toBeVisible();
  await expect(settings.getByRole("button", { name: "Change password", exact: true })).toHaveCount(
    0,
  );
  await settings.getByTestId("delete-account").click();
  await expect(settings.getByLabel("Current password", { exact: true })).toBeVisible();
  await expect(settings.getByLabel("New password", { exact: true })).toHaveCount(0);
  await expect(settings.getByRole("button", { name: "Send deletion code" })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "password-off-account-settings");
});
