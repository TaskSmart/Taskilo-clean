import type { TransactionalEmail } from "@rakazo/adapter-kit";
import { normalizeUiLocale } from "@rakazo/i18n";
import { createElement, Fragment } from "react";
import { Button, message as renderMessage } from "./email.js";
import { emailCopy, emailCopyAvailable } from "./email-copy/deployment-copy.js";

export function emailLocale(saved?: string | null, headers?: Headers | null): string {
  if (saved) return normalizeUiLocale(saved);
  let locale = "en",
    quality = 0;
  for (const part of headers?.get("accept-language")?.split(",") ?? []) {
    const match = part
      .trim()
      .match(
        /^([a-z]{1,8}(?:[-_][a-z0-9]{1,8})*)(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i,
      );
    if (!match) continue;
    const tag = match[1]!,
      q = match[2] === undefined ? 1 : Number(match[2]);
    const candidate = normalizeUiLocale(tag);
    if (q <= quality || (candidate === "en" && !/^en(?:[-_]|$)/i.test(tag))) continue;
    locale = candidate;
    quality = q;
  }
  return locale;
}

function message(
  to: string,
  locale: string,
  subject: string,
  paragraphs: string[],
  link?: { text: string; href: string },
): Promise<TransactionalEmail> {
  if (link) {
    const url = new URL(link.href);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      throw new Error("Invalid email link");
  }
  const safeSubject = Array.from(subject)
    .map((char) => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? " " : char))
    .join("");
  return renderMessage(
    to,
    normalizeUiLocale(locale),
    safeSubject,
    createElement(
      Fragment,
      null,
      ...paragraphs.map((text, index) => createElement("p", { key: index }, text)),
      // biome-ignore lint/correctness/noChildrenProp: createElement requires the component’s required children prop.
      link ? createElement(Button, { href: link.href, children: link.text }) : null,
    ),
  );
}

export async function pluginSubmissionReceivedEmail(email: string, locale = "en") {
  if (!emailCopyAvailable("plugin-received")) return null;
  const say = emailCopy("plugin-received", locale);
  return message(email, locale, say("subject"), [say("body")]);
}
export async function integrationClaimConfirmEmail(email: string, url: string, locale = "en") {
  if (!emailCopyAvailable("integration-claim")) return null;
  const say = emailCopy("integration-claim", locale);
  return message(email, locale, say("subject"), [say("body")], { text: say("link"), href: url });
}
export async function pluginSubmissionAdminEmail(
  to: string,
  row: { name: string; source: string | null; claim?: string | null; email: string },
  reviewUrl: string,
) {
  const id = row.claim ? "claim-admin" : "plugin-admin";
  if (!emailCopyAvailable(id)) return null;
  const say = emailCopy(id, "en");
  const values = { name: row.name, email: row.email, source: row.source ?? row.claim ?? "" };
  return message(to, "en", say("subject", values), [say("body", values)], {
    text: say("link"),
    href: reviewUrl,
  });
}
export async function pluginSubmissionReviewedEmail(
  row: {
    email: string;
    name: string;
    status: "approved" | "rejected";
    reason: string | null;
    claim?: boolean;
  },
  locale = "en",
) {
  const id = row.claim
    ? row.status === "approved"
      ? "claim-approved"
      : "claim-rejected"
    : row.status === "approved"
      ? "plugin-approved"
      : "plugin-rejected";
  if (!emailCopyAvailable(id)) return null;
  const say = emailCopy(id, locale);
  const values = { name: row.name };
  return message(row.email, locale, say("subject", values), [
    say("body", values),
    ...(row.reason ? [row.reason] : []),
  ]);
}
