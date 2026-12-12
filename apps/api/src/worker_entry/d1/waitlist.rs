//! The waitlist in D1.

use async_trait::async_trait;
use worker::wasm_bindgen::JsValue;

use super::{D1Store, counted, optional_text, refusal, text, time};
use crate::{
    auth::credentials::ClientDigest,
    limits::{Admission, Window},
    store::StoreResult,
    waitlist::{NewEntry, WaitlistStore},
};

#[async_trait]
impl WaitlistStore for D1Store {
    async fn join(&self, entry: &NewEntry, window: Window) -> StoreResult<Admission> {
        let email = text(entry.email.as_str());
        let client = optional_text(entry.client.as_ref().map(ClientDigest::as_str));
        // One statement, so the limit check and the insert are atomic in D1.
        let stored = self
            .changes(
                "join_waitlist",
                "INSERT INTO waitlist (email, client_digest, created_at) \
                 SELECT ?1, ?2, ?3 \
                 WHERE ?2 IS NULL OR (SELECT COUNT(*) FROM waitlist \
                        WHERE client_digest = ?2 AND created_at >= ?4) < ?5 \
                 ON CONFLICT(email) DO NOTHING",
                vec![
                    email.clone(),
                    client.clone(),
                    time(entry.created_at),
                    time(window.since()),
                    JsValue::from(window.max()),
                ],
            )
            .await?;
        if stored == 1 {
            return Ok(Admission::Admitted(()));
        }
        // Nothing was stored: the network's window is full, or the address is listed. The window is
        // read first, so a refusal never depends on who is listed.
        let full = match &entry.client {
            Some(_) => {
                self.full(
                    &window,
                    counted!("waitlist", "client_digest = ?3"),
                    vec![client],
                )
                .await?
            }
            None => None,
        };
        if full.is_some() {
            return Ok(refusal([full], &window));
        }
        let listed = self
            .finds(
                "waitlist_listed",
                "SELECT 1 AS ok FROM waitlist WHERE email = ?1",
                vec![email],
            )
            .await?;
        Ok(if listed {
            Admission::Admitted(())
        } else {
            // The window had no room when the statement ran and has since.
            refusal([None], &window)
        })
    }
}
