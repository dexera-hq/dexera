use std::{error::Error, fmt};

use async_trait::async_trait;
use serde_json::{Value, json};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Email {
    pub to: String,
    pub subject: String,
    pub text: String,
    pub html: String,
    /// Prevents duplicate delivery when a send is retried.
    pub idempotency_key: String,
    /// Sign-in code included only so the local log mailer can print it.
    pub(crate) code: String,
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

pub fn sign_in_code_email(
    to: &str,
    code: &str,
    valid_minutes: i64,
    idempotency_key: &str,
) -> Email {
    let text = format!(
        "Your Dexera sign-in code is {code}.\n\nIt expires in {valid_minutes} minutes. \
         If you didn't request it, you can ignore this email.\n"
    );
    let html = format!(
        r#"<!doctype html><html><body style="margin:0;background:#ffffff;color:#0a0a0a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:48px 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:420px">
<tr><td style="font-size:16px;font-weight:500;padding-bottom:32px">Dexera</td></tr>
<tr><td style="font-size:15px;line-height:24px;padding-bottom:16px">Use this code to sign in:</td></tr>
<tr><td style="font-size:32px;letter-spacing:8px;font-weight:500;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding-bottom:24px">{code}</td></tr>
<tr><td style="font-size:14px;line-height:22px;color:#525252">It expires in {valid_minutes} minutes. If you didn't request it, you can ignore this email.</td></tr>
</table></td></tr></table></body></html>"#
    );
    Email {
        to: to.to_owned(),
        subject: format!("Your Dexera sign-in code: {code}"),
        text,
        html,
        idempotency_key: idempotency_key.to_owned(),
        code: code.to_owned(),
    }
}

/// JSON body for `POST https://api.resend.com/emails`.
pub fn resend_payload(email: &Email, from: &str) -> Value {
    json!({
        "from": from,
        "to": [email.to],
        "subject": email.subject,
        "text": email.text,
        "html": email.html,
    })
}

/// Local development delivery. Configuration only allows it when DEXERA_ENVIRONMENT=local.
pub struct LogMailer;

#[async_trait]
impl Mailer for LogMailer {
    async fn send(&self, email: &Email) -> Result<(), MailError> {
        tracing::info!(
            to = %email.to,
            code = %email.code,
            "local_sign_in_code"
        );
        Ok(())
    }
}
