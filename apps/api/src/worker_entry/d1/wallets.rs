//! Linked wallets in D1.

use async_trait::async_trait;
use serde::Deserialize;

use super::{D1Store, counted, failed, number, text, time};
use crate::{
    clock::Timestamp,
    limits::{Admission, Window},
    sql,
    store::{AccountId, ChallengeId, StoreError, StoreResult, WalletId},
    wallets::{
        MAX_WALLETS,
        ownership::WalletAddress,
        store::{Challenge, Linked, WalletRecord, WalletStore},
    },
};

#[derive(Deserialize)]
struct WalletRow {
    id: String,
    address: String,
    name: String,
    linked_at: i64,
    verified_at: i64,
}

impl WalletRow {
    fn record(self) -> StoreResult<WalletRecord> {
        Ok(WalletRecord {
            id: WalletId::from_stored(&self.id)?,
            address: WalletAddress::parse(&self.address).ok_or(StoreError)?,
            name: self.name,
            linked_at: Timestamp::from_unix_ms(self.linked_at),
            verified_at: Timestamp::from_unix_ms(self.verified_at),
        })
    }
}

#[derive(Deserialize)]
struct ChallengeRow {
    address: String,
    message: String,
    created_at: i64,
    expires_at: i64,
}

#[async_trait]
impl WalletStore for D1Store {
    async fn create_challenge(
        &self,
        challenge: &Challenge,
        window: Window,
    ) -> StoreResult<Admission> {
        const OPERATION: &str = "wallet_challenge";
        let owner = challenge.owner.to_string();
        // The insert counts before the erasure runs, and the erasure changes nothing unless the
        // insert was made: both are one transaction.
        let results = self
            .batch(
                OPERATION,
                vec![
                    (
                        sql::CHALLENGE_CREATE,
                        vec![
                            text(&challenge.id.to_string()),
                            text(&owner),
                            text(challenge.address.as_str()),
                            text(&challenge.message),
                            time(challenge.created_at),
                            time(challenge.expires_at),
                            time(window.since()),
                            number(window.max()),
                        ],
                    ),
                    (
                        sql::CHALLENGE_REPLACE,
                        vec![text(&owner), text(&challenge.id.to_string())],
                    ),
                ],
            )
            .await?;
        if Self::changed(&results, 0, OPERATION)? == 1 {
            return Ok(Admission::Admitted(()));
        }
        let full = self
            .full(
                &window,
                counted!("wallet_challenges", "owner_id = ?3"),
                vec![text(&owner)],
            )
            .await?;
        Ok(Admission::Refused(
            full.unwrap_or_else(|| window.full(None)),
        ))
    }

    async fn take_challenge(
        &self,
        owner: AccountId,
        id: ChallengeId,
        now: Timestamp,
    ) -> StoreResult<Option<Challenge>> {
        const OPERATION: &str = "wallet_challenge_take";
        // One transaction: of two requests with the same message, only one reads it.
        let values = || vec![text(&id.to_string()), text(&owner.to_string()), time(now)];
        let results = self
            .batch(
                OPERATION,
                vec![
                    (sql::CHALLENGE_READ, values()),
                    (sql::CHALLENGE_ERASE, values()),
                ],
            )
            .await?;
        if Self::changed(&results, 1, OPERATION)? != 1 {
            return Ok(None);
        }
        let rows: Vec<ChallengeRow> = results
            .first()
            .ok_or(StoreError)?
            .results()
            .map_err(failed(OPERATION))?;
        let row = rows.into_iter().next().ok_or(StoreError)?;
        Ok(Some(Challenge {
            id,
            owner,
            address: WalletAddress::parse(&row.address).ok_or(StoreError)?,
            message: row.message,
            created_at: Timestamp::from_unix_ms(row.created_at),
            expires_at: Timestamp::from_unix_ms(row.expires_at),
        }))
    }

    async fn link(&self, owner: AccountId, wallet: &WalletRecord) -> StoreResult<Linked> {
        let rows: Vec<WalletRow> = self
            .all(
                "wallet_link",
                sql::WALLET_LINK,
                vec![
                    text(&wallet.id.to_string()),
                    text(&owner.to_string()),
                    text(wallet.address.as_str()),
                    text(&wallet.name),
                    time(wallet.verified_at),
                    number(MAX_WALLETS),
                ],
            )
            .await?;
        let Some(row) = rows.into_iter().next() else {
            return Ok(Linked::Full);
        };
        let linked = row.record()?;
        Ok(if linked.id == wallet.id {
            Linked::Created(linked)
        } else {
            Linked::Confirmed(linked)
        })
    }

    async fn wallets(&self, owner: AccountId) -> StoreResult<Vec<WalletRecord>> {
        let rows: Vec<WalletRow> = self
            .all(
                "wallets",
                sql::OWNER_WALLETS,
                vec![text(&owner.to_string())],
            )
            .await?;
        let mut wallets = rows
            .into_iter()
            .map(WalletRow::record)
            .collect::<StoreResult<Vec<_>>>()?;
        wallets.sort_by_key(|wallet| (wallet.linked_at, wallet.id.to_string()));
        Ok(wallets)
    }

    async fn rename(&self, owner: AccountId, id: WalletId, name: &str) -> StoreResult<bool> {
        self.changes(
            "wallet_rename",
            sql::WALLET_RENAME,
            vec![text(&id.to_string()), text(&owner.to_string()), text(name)],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn unlink(&self, owner: AccountId, id: WalletId) -> StoreResult<bool> {
        self.changes(
            "wallet_unlink",
            sql::WALLET_UNLINK,
            vec![text(&id.to_string()), text(&owner.to_string())],
        )
        .await
        .map(|changes| changes >= 1)
    }

    async fn delete_stale(&self, created_before: Timestamp) -> StoreResult<()> {
        self.changes(
            "wallet_challenges_stale",
            sql::CHALLENGES_STALE,
            vec![time(created_before)],
        )
        .await
        .map(drop)
    }
}
