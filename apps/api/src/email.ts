import { Resend } from "resend";

export type EmailBindings = {
  RESEND_API_KEY: string;
  RESEND_FROM: string;
  WEB_ORIGIN: string;
};

type EmailMessage = {
  to: string;
  subject: string;
  heading: string;
  body: string;
  action?: { label: string; url: string };
  idempotencyKey: string;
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
    throw new Error("Resend is not configured");
  }

  const actionHtml = message.action
    ? `<p style="margin:32px 0"><a href="${escapeHtml(message.action.url)}" style="background:#050505;color:#f5f5f2;padding:14px 22px;text-decoration:none;font-weight:600">${escapeHtml(message.action.label)}</a></p>`
    : "";
  const actionText = message.action ? `\n\n${message.action.label}: ${message.action.url}` : "";

  const resend = new Resend(bindings.RESEND_API_KEY);
  const { error } = await resend.emails.send(
    {
      from: bindings.RESEND_FROM,
      to: message.to,
      subject: message.subject,
      html: `<div style="background:#f5f5f2;color:#050505;font-family:Arial,sans-serif;padding:40px"><div style="max-width:560px;margin:auto"><p style="font-size:12px;letter-spacing:2px">DEXERA</p><h1 style="font-size:32px;line-height:1.1">${escapeHtml(message.heading)}</h1><p style="color:#50504b;line-height:1.6">${escapeHtml(message.body)}</p>${actionHtml}<p style="margin-top:40px;color:#777770;font-size:12px">Know what moves. Before it moves.</p></div></div>`,
      text: `DEXERA\n\n${message.heading}\n\n${message.body}${actionText}`,
    },
    { idempotencyKey: message.idempotencyKey },
  );
  if (error) throw new Error(error.message);
}

export function waitlistAcknowledgment(bindings: EmailBindings, email: string, entryId: string) {
  return sendEmail(bindings, {
    to: email,
    subject: "You’re on the Dexera waitlist",
    heading: "Your place is saved.",
    body: "We’ll let you know when your Dexera access is ready. No further action is needed.",
    idempotencyKey: `waitlist-${entryId}`,
  });
}

export function accessInvitationEmail(
  bindings: EmailBindings,
  email: string,
  token: string,
  invitationId: string,
) {
  const url = `${bindings.WEB_ORIGIN}/register?invite=${encodeURIComponent(token)}`;
  return sendEmail(bindings, {
    to: email,
    subject: "Your Dexera access is ready",
    heading: "You’re invited to Dexera.",
    body: "Create your account within seven days. This private link can be used once and verifies your email address.",
    action: { label: "Create your account", url },
    idempotencyKey: `invitation-${invitationId}`,
  });
}
