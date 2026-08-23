import type { EmailJob } from "@dexera/contracts";
import type { Locale } from "@dexera/localization";

import * as m from "./paraglide/messages.js";

export type EmailMessage = {
  to: string;
  subject: string;
  heading: string;
  body: string;
  action?: { label: string; url: string };
  idempotencyKey: string;
  locale: Locale;
};

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function renderEmail(job: EmailJob): EmailMessage {
  switch (job.kind) {
    case "waitlist.acknowledgment":
      return {
        to: job.recipient,
        locale: job.locale,
        subject: m.email_waitlist_subject({}, { locale: job.locale }),
        heading: m.email_waitlist_heading({}, { locale: job.locale }),
        body: m.email_waitlist_body({}, { locale: job.locale }),
        idempotencyKey: job.idempotencyKey,
      };
    case "access.invitation":
      return {
        to: job.recipient,
        locale: job.locale,
        subject: m.email_invite_subject({}, { locale: job.locale }),
        heading: m.email_invite_heading({}, { locale: job.locale }),
        body: m.email_invite_body({}, { locale: job.locale }),
        action: { label: m.email_invite_action({}, { locale: job.locale }), url: job.actionUrl },
        idempotencyKey: job.idempotencyKey,
      };
    case "auth.email-verification":
      return {
        to: job.recipient,
        locale: job.locale,
        subject: m.email_verify_subject({}, { locale: job.locale }),
        heading: m.email_verify_heading({}, { locale: job.locale }),
        body: m.email_verify_body({}, { locale: job.locale }),
        action: { label: m.email_verify_action({}, { locale: job.locale }), url: job.actionUrl },
        idempotencyKey: job.idempotencyKey,
      };
    case "auth.password-reset":
      return {
        to: job.recipient,
        locale: job.locale,
        subject: m.email_reset_subject({}, { locale: job.locale }),
        heading: m.email_reset_heading({}, { locale: job.locale }),
        body: m.email_reset_body({}, { locale: job.locale }),
        action: { label: m.email_reset_action({}, { locale: job.locale }), url: job.actionUrl },
        idempotencyKey: job.idempotencyKey,
      };
  }
}

export function renderResendPayload(message: EmailMessage, from: string) {
  const actionHtml = message.action
    ? `<p style="margin:32px 0"><a href="${escapeHtml(message.action.url)}" style="background:#050505;color:#f5f5f2;padding:14px 22px;text-decoration:none;font-weight:600">${escapeHtml(message.action.label)}</a></p>`
    : "";
  const actionText = message.action ? `\n\n${message.action.label}: ${message.action.url}` : "";

  return {
    from,
    to: message.to,
    subject: message.subject,
    html: `<!doctype html><html lang="${message.locale}"><body><div style="background:#f5f5f2;color:#050505;font-family:Arial,sans-serif;padding:40px"><div style="max-width:560px;margin:auto"><p style="font-size:12px;letter-spacing:2px">DEXERA</p><h1 style="font-size:32px;line-height:1.1">${escapeHtml(message.heading)}</h1><p style="color:#50504b;line-height:1.6">${escapeHtml(message.body)}</p>${actionHtml}<p style="margin-top:40px;color:#777770;font-size:12px">${escapeHtml(m.email_footer({}, { locale: message.locale }))}</p></div></div></body></html>`,
    text: `DEXERA\n\n${message.heading}\n\n${message.body}${actionText}`,
  };
}
