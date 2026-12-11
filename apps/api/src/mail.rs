//! Outgoing email: the `Mailer` port, the sign-in message and the local log adapter.
//! The Resend adapter lives in `worker_entry`; its payload is built here so tests cover it.

use std::{error::Error, fmt, time::Duration};

use async_trait::async_trait;
use serde_json::{Value, json};

use crate::{
    auth::credentials::{EmailAddress, EmailCode},
    store::CodeId,
};

/// A rendered message. `Debug` output omits the content, which contains the code.
#[derive(Clone, PartialEq, Eq)]
pub struct Email {
    pub to: EmailAddress,
    pub subject: String,
    pub text: String,
    pub html: String,
    /// Prevents duplicate delivery when a send is retried.
    pub idempotency_key: String,
    /// Kept only so the local log mailer can print it.
    pub(crate) code: EmailCode,
}

impl fmt::Debug for Email {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("Email")
            .field("to", &self.to)
            .field("idempotency_key", &self.idempotency_key)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MailError;

impl fmt::Display for MailError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("email delivery failed")
    }
}

impl Error for MailError {}

#[async_trait]
pub trait Mailer: Send + Sync {
    async fn send(&self, email: &Email) -> Result<(), MailError>;
}

/// What an emailed code is for. Either proves the address; the words tell the person why it came,
/// so a code they did not ask for to set a password says that someone is at their account.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodePurpose {
    SignIn,
    SetPassword,
    ResetPassword,
}

impl CodePurpose {
    /// The subject's start, the line above the code, and what to do with an unrequested one.
    const fn words(self) -> (&'static str, &'static str, &'static str) {
        match self {
            Self::SignIn => (
                "Your Dexera sign-in code",
                "Use this code to sign in:",
                "If you didn't request it, you can ignore this email.",
            ),
            Self::SetPassword => (
                "Your Dexera code to set a password",
                "Use this code to set your password:",
                "If you didn't request it, someone may be signed in to your account. Don't share \
                 the code. Setting a password yourself in Settings signs out every other device.",
            ),
            Self::ResetPassword => (
                "Your Dexera code to reset your password",
                "Use this code to reset your password:",
                "If you didn't request it, you can ignore this email. Your password stays the same.",
            ),
        }
    }
}

pub fn sign_in_code_email(
    to: &EmailAddress,
    code: &EmailCode,
    valid_for: Duration,
    id: CodeId,
) -> Email {
    code_email(to, code, valid_for, id, CodePurpose::SignIn)
}

pub fn code_email(
    to: &EmailAddress,
    code: &EmailCode,
    valid_for: Duration,
    id: CodeId,
    purpose: CodePurpose,
) -> Email {
    let (subject, lead, unrequested) = purpose.words();
    let valid_minutes = valid_for.as_secs() / 60;
    let code_text = code.as_str();
    let text =
        format!("{lead} {code_text}\n\nIt expires in {valid_minutes} minutes. {unrequested}\n");
    let html = format!(
        r#"<!doctype html><html><body style="margin:0;background:#ffffff;color:#0a0a0a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:48px 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:420px">
<tr><td style="font-size:16px;font-weight:500;padding-bottom:32px">Dexera</td></tr>
<tr><td style="font-size:15px;line-height:24px;padding-bottom:16px">{lead}</td></tr>
<tr><td style="font-size:32px;letter-spacing:8px;font-weight:500;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding-bottom:24px">{code_text}</td></tr>
<tr><td style="font-size:14px;line-height:22px;color:#525252">It expires in {valid_minutes} minutes. {unrequested}</td></tr>
</table></td></tr></table></body></html>"#
    );
    Email {
        to: to.clone(),
        subject: format!("{subject}: {code_text}"),
        text,
        html,
        idempotency_key: id.to_string(),
        code: code.clone(),
    }
}

/// JSON body for `POST https://api.resend.com/emails`.
pub fn resend_payload(email: &Email, from: &str) -> Value {
    json!({
        "from": from,
        "to": [email.to.as_str()],
        "subject": email.subject,
        "text": email.text,
        "html": email.html,
    })
}

/// Local development delivery. Configuration only allows it in the local environment.
pub struct LogMailer;

#[async_trait]
impl Mailer for LogMailer {
    async fn send(&self, email: &Email) -> Result<(), MailError> {
        tracing::info!(
            to = email.to.as_str(),
            code = email.code.as_str(),
            "local_sign_in_code"
        );
        Ok(())
    }
}
