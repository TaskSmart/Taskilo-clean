import { createHash, randomBytes } from "node:crypto";
import type { BotChallengeProvider, TransactionalEmailProvider } from "@rakazo/adapter-kit";
import { TASKILO_STAGING_ORIGIN, taskiloWebsiteOrigin } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging";
import type { Context } from "hono";
import { Hono } from "hono";
import type { BetaAccessStore, BetaPlatform, BetaRequest } from "./beta-access-store.js";
import { readBoundedBody } from "./http/http-body.js";

export interface BetaAccessOptions {
  enabled: boolean;
  origin: string;
  store: BetaAccessStore;
  email?: TransactionalEmailProvider;
  iosUrl?: string;
  androidUrl?: string;
  /** Requests require operator approval unless explicitly opting into open enrollment. */
  invitationOnly?: boolean;
  challengeRequired?: boolean;
  challenge?: BotChallengeProvider;
  onDeliveryError?: () => void;
  now?: () => Date;
}

const TOKEN = /^[a-f0-9]{64}$/;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

/** Only store-owned invitation URLs can be placed in customer emails. */
export function betaInstallUrl(platform: BetaPlatform, value?: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    if (
      platform === "ios" &&
      url.hostname === "testflight.apple.com" &&
      /^\/join\/[a-z0-9]+\/?$/i.test(url.pathname)
    )
      return url.href;
    if (
      platform === "android" &&
      url.hostname === "play.google.com" &&
      (/^\/apps\/testing\/[a-z0-9_.]+\/?$/i.test(url.pathname) ||
        (url.pathname === "/store/apps/details" && Boolean(url.searchParams.get("id"))))
    )
      return url.href;
  } catch {
    /* Invalid configuration must never become an email link. */
  }
  return null;
}

export function betaAccessRoutes(options: BetaAccessOptions) {
  const app = new Hono();
  const now = options.now ?? (() => new Date());
  const origin = new URL(options.origin).origin;
  const websiteOrigin = taskiloWebsiteOrigin(origin);
  const trusted = new Set([origin, websiteOrigin]);
  if (origin !== TASKILO_STAGING_ORIGIN) trusted.add("https://www.taskilo.ai");
  const page = (title: string, content: string) =>
    betaPage(title, content, new URL("/download/", websiteOrigin).href);
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    // Send only the origin, never the confirmation token. `no-referrer`
    // makes browser form POSTs use an opaque Origin and fail our CSRF check.
    c.header("Referrer-Policy", "strict-origin");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
    if (!options.enabled || !options.email)
      return c.json(
        { error: "Beta requests are temporarily unavailable. Use Taskilo online." },
        503,
      );
    if (c.req.method === "POST" && !trusted.has(c.req.header("origin") ?? ""))
      return c.json({ error: "Invalid origin" }, 403);
    await next();
  });
  const requestAccess = async (c: Context) => {
    if (!c.req.header("content-type")?.toLowerCase().startsWith("application/json"))
      return c.json({ error: "JSON required" }, 415);
    const raw = await readBoundedBody(c.req.raw, 4_096);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw ?? "");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json({ error: "Invalid request" }, 400);
    }
    if (typeof body.contactNote === "string" && body.contactNote.trim())
      return c.json({ ok: true });
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !["ios", "android"].includes(String(body.platform)) ||
      body.consent !== true
    ) {
      return c.json({ error: "Enter a valid email and consent to beta emails." }, 400);
    }
    if (options.challengeRequired && !options.challenge)
      return c.json({ error: "Beta registration is temporarily unavailable." }, 503);
    if (options.challenge) {
      const challengeToken = typeof body.challengeToken === "string" ? body.challengeToken : "";
      const verified =
        challengeToken.length > 0 &&
        challengeToken.length <= 2_048 &&
        ((await bestEffort(
          "beta access verify",
          options.challenge.verify({
            token: challengeToken,
            hostname: new URL(c.req.header("origin")!).hostname,
            action: "beta-access",
          }),
        )) ??
          false);
      if (!verified)
        return c.json({ error: "Please complete the verification and try again." }, 403);
    }
    const token = randomBytes(32).toString("hex");
    let record: BetaRequest | null;
    try {
      record = await options.store.reserve(
        email,
        body.platform as BetaPlatform,
        hash(token),
        now(),
      );
    } catch {
      return c.json({ error: "Beta requests are temporarily unavailable." }, 503);
    }
    if (record) {
      const url = new URL("/api/beta/confirm", origin);
      url.searchParams.set("token", token);
      try {
        await options.email!.send({
          to: email,
          subject: "Confirm your Taskilo mobile beta request",
          text: `Confirm your ${body.platform === "ios" ? "iPhone / iPad" : "Android"} beta request:\n\n${url.href}\n\nThis link expires in 24 hours. A request is not an App Store or Google Play invitation. If you did not request this, ignore this email.`,
          html: `<h1>Taskilo mobile beta</h1><p><a href="${escapeHtml(url.href)}">Confirm your beta request</a></p><p>This link expires in 24 hours. A request is not a store invitation. If you did not request this, ignore this email.</p>`,
        });
      } catch {
        await bestEffort("beta access release", options.store.release(record.id, hash(token)));
        options.onDeliveryError?.();
        return c.json({ error: "We could not send your confirmation. Please try again." }, 503);
      }
    }
    // Same response for an existing request, cooldown, or a new address.
    return c.json({ ok: true });
  };
  // Caddy sends staging's /api/beta straight here; Vercel forwards to /request.
  app.post("/", requestAccess);
  app.post("/request", requestAccess);
  app.get("/confirm", (c) => {
    const token = c.req.query("token") ?? "";
    if (!TOKEN.test(token))
      return c.html(
        page("Invalid link", "Request a new confirmation from the download page."),
        400,
      );
    // Link scanners may GET this page. Only the explicit POST confirms consent.
    return c.html(
      page(
        "Confirm your beta request",
        `<p>Receive Taskilo beta access emails for the platform you selected. This does not create an app account.</p><form method="post" action="/api/beta/confirm"><input type="hidden" name="token" value="${token}"/><button type="submit">Confirm email</button></form>`,
      ),
    );
  });
  app.post("/confirm", async (c) => {
    if (!c.req.header("content-type")?.startsWith("application/x-www-form-urlencoded"))
      return c.json({ error: "Invalid request" }, 415);
    const raw = await readBoundedBody(c.req.raw, 256);
    const token = new URLSearchParams(raw ?? "").get("token") ?? "";
    let record: BetaRequest | null;
    try {
      record = TOKEN.test(token) ? await options.store.confirm(hash(token), now()) : null;
    } catch {
      return c.html(
        page(
          "Please try again",
          "The tester list is temporarily unavailable. Your link has not been confirmed.",
        ),
        503,
      );
    }
    if (!record)
      return c.html(
        page(
          "Link expired or already used",
          "If you already confirmed, your place on the tester list is saved. Otherwise request a new link.",
        ),
        400,
      );
    const platform = record.platform as BetaPlatform;
    const installUrl =
      options.invitationOnly !== false
        ? null
        : betaInstallUrl(platform, platform === "ios" ? options.iosUrl : options.androidUrl);
    const instructions = installUrl
      ? `Open ${installUrl} on your ${platform === "ios" ? "iPhone or iPad (install Apple's TestFlight app first)" : "Android device, using the Google account enrolled in the test"}. Follow the store instructions, then sign in with your Taskilo account. Store eligibility and beta approval still apply.`
      : "Your email is confirmed and your beta access request is saved. Mobile access is by invitation only. We will review your request and email a store invitation if approved. Confirmation does not grant access or guarantee an invitation.";
    let emailSent = false;
    try {
      await options.email!.send({
        to: record.email,
        subject: "Your Taskilo mobile beta request is confirmed",
        text: `${instructions}\n\nUse Taskilo online now: ${origin}/sign-up\n\nTo leave the beta list, contact hello@taskilo.ai. These are beta access emails, not a marketing subscription.`,
        html: `<h1>You’re on the Taskilo tester list</h1><p>${escapeHtml(instructions)}</p>${installUrl ? `<p><a href="${escapeHtml(installUrl)}">Open beta installation</a></p>` : ""}<p><a href="${escapeHtml(origin)}/sign-up">Use Taskilo online</a></p><p>To leave the beta list, contact hello@taskilo.ai. These are beta access emails, not a marketing subscription.</p>`,
      });
      emailSent = true;
      await options.store.delivered(record.id, now());
    } catch {
      options.onDeliveryError?.();
    }
    return c.html(
      page(
        "Email confirmed",
        `<p>${escapeHtml(instructions)}</p>${installUrl ? `<p><a href="${escapeHtml(installUrl)}">Open beta installation</a></p>` : ""}<p>${emailSent ? "We also sent these instructions by email." : "Your place is saved, but the follow-up email could not be delivered. Please keep this page or contact hello@taskilo.ai."}</p>`,
      ),
    );
  });
  return app;
}

function betaPage(title: string, content: string, downloadUrl: string) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)} — Taskilo</title><style>body{font:18px system-ui;background:#0b0d12;color:#f3f4f6;max-width:560px;margin:12vh auto;padding:24px;line-height:1.6}a{color:#96b6ff}button{background:#2860ed;color:white;border:0;border-radius:12px;padding:14px 24px;font:inherit;cursor:pointer}</style><h1>${escapeHtml(title)}</h1>${content}<p><a href="${escapeHtml(downloadUrl)}">Back to downloads</a></p></html>`;
}
