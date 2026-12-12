//! The waitlist in D1.

use async_trait::async_trait;
use worker::wasm_bindgen::JsValue;

use super::{D1Store, counted, id, refusal, text, time};
use crate::{
    clock::Timestamp,
    limits::{Admission, Window},
    store::StoreResult,
    waitlist::{NewEntry, WaitlistStore},
};

const LIST: &str = "INSERT INTO waitlist (email, created_at) VALUES (?1, ?2) \
                    ON CONFLICT(email) DO NOTHING";

#[async_trait]
impl WaitlistStore for D1Store {
    async fn join(&self, entry: &NewEntry, window: Window) -> StoreResult<Admission> {
        let email = text(entry.email.as_str());
        let Some(client) = &entry.client else {
            // No network to count: the address is listed, or already was.
            self.changes("join_waitlist", LIST, vec![email, time(entry.created_at)])
                .await?;
            return Ok(Admission::Admitted(()));
        };
        let client = text(client.as_str());
        let attempt = id(uuid::Uuid::new_v4());
        // One transaction: the attempt is counted and stored by one statement, and the address
        // is listed only if that attempt was. A listed address costs an attempt like a new one.
        let results = self
            .batch(
                "join_waitlist",
                vec![
                    (
                        "INSERT INTO waitlist_attempts (id, client_digest, created_at) \
                         SELECT ?1, ?2, ?3 \
                         WHERE (SELECT COUNT(*) FROM waitlist_attempts \
                                WHERE client_digest = ?2 AND created_at >= ?4) < ?5",
                        vec![
                            attempt.clone(),
                            client.clone(),
                            time(entry.created_at),
                            time(window.since()),
                            JsValue::from(window.max()),
                        ],
                    ),
                    (
                        "INSERT INTO waitlist (email, created_at) \
                         SELECT ?1, ?2 \
                         WHERE EXISTS (SELECT 1 FROM waitlist_attempts WHERE id = ?3) \
                         ON CONFLICT(email) DO NOTHING",
                        vec![email, time(entry.created_at), attempt],
                    ),
                ],
            )
            .await?;
        if Self::changed(&results, 0, "join_waitlist")? == 1 {
            return Ok(Admission::Admitted(()));
        }
        let full = self
            .full(
                &window,
                counted!("waitlist_attempts", "client_digest = ?3"),
                vec![client],
            )
            .await?;
        Ok(refusal([full], &window))
    }

    async fn delete_stale(&self, created_before: Timestamp) -> StoreResult<()> {
        self.changes(
            "delete_stale_waitlist_attempts",
            "DELETE FROM waitlist_attempts WHERE created_at < ?1",
            vec![time(created_before)],
        )
        .await
        .map(drop)
    }
}
