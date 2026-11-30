//! Email delivery with Resend.

use std::time::Duration;

use async_trait::async_trait;
use futures_util::future::{Either, select};
use worker::{
    Delay, Fetch, Headers, Method, Request, RequestInit, send::IntoSendFuture,
    wasm_bindgen::JsValue,
};

use crate::mail::{Email, MailError, Mailer, resend_payload};

const RESEND_URL: &str = "https://api.resend.com/emails";

const RESEND_TIMEOUT: Duration = Duration::from_secs(8);

pub(super) struct ResendMailer {
    pub(super) api_key: String,
    pub(super) from: String,
}

#[async_trait]
impl Mailer for ResendMailer {
    async fn send(&self, email: &Email) -> Result<(), MailError> {
        let request = async {
            let headers = Headers::new();
            headers.set("Authorization", &format!("Bearer {}", self.api_key))?;
            headers.set("Content-Type", "application/json")?;
            headers.set("Idempotency-Key", &email.idempotency_key)?;
            headers.set("User-Agent", "dexera-api")?;
            let body = resend_payload(email, &self.from).to_string();
            let mut init = RequestInit::new();
            init.with_method(Method::Post)
                .with_headers(headers)
                .with_body(Some(JsValue::from_str(&body)));
            let request = Request::new_with_init(RESEND_URL, &init)?;
            let response = Fetch::Request(request).send().await?;
            Ok::<u16, worker::Error>(response.status_code())
        };
        let outcome = async {
            let request = std::pin::pin!(request);
            let timeout = std::pin::pin!(Delay::from(RESEND_TIMEOUT));
            match select(request, timeout).await {
                Either::Left((result, _)) => Some(result),
                Either::Right(_) => None,
            }
        }
        .into_send()
        .await;
        match outcome {
            Some(Ok(status)) if (200..300).contains(&status) => Ok(()),
            Some(Ok(status)) => {
                tracing::error!(status, "resend_rejected");
                Err(MailError)
            }
            Some(Err(_)) => {
                tracing::error!("resend_unreachable");
                Err(MailError)
            }
            None => {
                tracing::error!("resend_timeout");
                Err(MailError)
            }
        }
    }
}
