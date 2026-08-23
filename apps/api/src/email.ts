import { resendEmailResponseSchema } from "@dexera/contracts";
import type { Locale } from "@dexera/localization";

import { normalizeErrorClass, ProviderError } from "./observability";
import * as m from "./paraglide/messages.js";

export type EmailBindings = {
  RESEND_API_KEY: string;
  RESEND_API_URL?: string;
  RESEND_FROM: string;
  WEB_ORIGIN: string;
};

const DEFAULT_RESEND_API_URL = "https://api.resend.com";

type EmailMessage = {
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

export async function sendEmail(bindings: EmailBindings, message: EmailMessage) {
  if (!bindings.RESEND_API_KEY || !bindings.RESEND_FROM) {
    throw new ProviderError("resend", "ConfigurationError");
  }

  const actionHtml = message.action
    ? `<p style="margin:32px 0"><a href="${escapeHtml(message.action.url)}" style="background:#050505;color:#f5f5f2;padding:14px 22px;text-decoration:none;font-weight:600">${escapeHtml(message.action.label)}</a></p>`
    : "";
  const actionText = message.action ? `\n\n${message.action.label}: ${message.action.url}` : "";

  try {
    const resendApiUrl = bindings.RESEND_API_URL?.trim() || DEFAULT_RESEND_API_URL;
    const response = await fetch(new URL("emails", `${resendApiUrl.replace(/\/+$/u, "")}/`), {
      method: "POST",
      headers: {
        authorization: `Bearer ${bindings.RESEND_API_KEY}`,
        "content-type": "application/json",
        "idempotency-key": message.idempotencyKey,
      },
      body: JSON.stringify({
        from: bindings.RESEND_FROM,
        to: message.to,
        subject: message.subject,
        html: `<!doctype html><html lang="${message.locale}"><body><div style="background:#f5f5f2;color:#050505;font-family:Arial,sans-serif;padding:40px"><div style="max-width:560px;margin:auto"><p style="font-size:12px;letter-spacing:2px">DEXERA</p><h1 style="font-size:32px;line-height:1.1">${escapeHtml(message.heading)}</h1><p style="color:#50504b;line-height:1.6">${escapeHtml(message.body)}</p>${actionHtml}<p style="margin-top:40px;color:#777770;font-size:12px">${escapeHtml(m.email_footer({}, { locale: message.locale }))}</p></div></div></body></html>`,
        text: `DEXERA\n\n${message.heading}\n\n${message.body}${actionText}`,
      }),
    });
    if (!response.ok) throw new ProviderError("resend", "ProviderResponseError");

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ProviderError("resend", "ResponseValidationError");
    }
    if (!resendEmailResponseSchema.safeParse(payload).success) {
      throw new ProviderError("resend", "ResponseValidationError");
    }
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError("resend", normalizeErrorClass(error));
  }
}

export function waitlistAcknowledgment(
  bindings: EmailBindings,
  email: string,
  entryId: string,
  locale: Locale,
) {
  return sendEmail(bindings, {
    to: email,
    locale,
    subject: m.email_waitlist_subject({}, { locale }),
    heading: m.email_waitlist_heading({}, { locale }),
    body: m.email_waitlist_body({}, { locale }),
    idempotencyKey: `waitlist-${entryId}`,
  });
}

export function accessInvitationEmail(
  bindings: EmailBindings,
  email: string,
  token: string,
  invitationId: string,
  locale: Locale,
) {
  const url = `${bindings.WEB_ORIGIN}/${locale}/register?invite=${encodeURIComponent(token)}`;
  return sendEmail(bindings, {
    to: email,
    locale,
    subject: m.email_invite_subject({}, { locale }),
    heading: m.email_invite_heading({}, { locale }),
    body: m.email_invite_body({}, { locale }),
    action: { label: m.email_invite_action({}, { locale }), url },
    idempotencyKey: `invitation-${invitationId}`,
  });
}
