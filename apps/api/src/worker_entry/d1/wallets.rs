//! Linked wallets in D1.

use async_trait::async_trait;
use serde::Deserialize;

use super::{CreatedRow, D1Store, counted, failed, number, text, time};
use crate::{
    clock::Timestamp,
    limits::{Admission, Window},
    store::{AccountId, ChallengeId, StoreError, StoreResult, WalletId},
    wallets::{
        MAX_WALLETS, WalletName,
        ledger::Ledger,
        ownership::WalletAddress,
        sql,
        store::{Challenge, Linked, StoredLedger, WalletRecord, WalletStore},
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
            name: WalletName::try_from(self.name).map_err(|_| StoreError)?,
            linked_at: Timestamp::from_unix_ms(self.linked_at),
            verified_at: Timestamp::from_unix_ms(self.verified_at),
        })
    }
}

#[derive(Deserialize)]
struct LedgerRow {
    #[serde(flatten)]
    wallet: WalletRow,
    revision: Option<u32>,
    body: Option<String>,
    part: u32,
}

/// A single select reads every segment at the same revision.
fn records(mut rows: Vec<LedgerRow>) -> StoreResult<Vec<StoredLedger>> {
    rows.sort_by(|a, b| {
        (a.wallet.linked_at, &a.wallet.id, a.part).cmp(&(b.wallet.linked_at, &b.wallet.id, b.part))
    });
    let mut rows = rows.into_iter().peekable();
    let mut result = Vec::new();
    while let Some(mut head) = rows.next() {
        while let Some(part) = rows.next_if(|row| row.wallet.id == head.wallet.id) {
            head.body
                .as_mut()
                .ok_or(StoreError)?
                .push_str(&part.body.ok_or(StoreError)?);
        }
        result.push(StoredLedger {
            wallet: head.wallet.record()?,
            revision: head.revision.unwrap_or(0),
            ledger: head
                .body
                .as_deref()
                .map(|body| Ledger::from_stored(body).ok_or(StoreError))
                .transpose()?,
        });
    }
    Ok(result)
}

#[derive(Deserialize)]
struct StepRow {}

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
                    text(wallet.name.as_str()),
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

    async fn rename(&self, owner: AccountId, id: WalletId, name: &WalletName) -> StoreResult<bool> {
        self.changes(
            "wallet_rename",
            sql::WALLET_RENAME,
            vec![
                text(&id.to_string()),
                text(&owner.to_string()),
                text(name.as_str()),
            ],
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

    async fn take_step(&self, owner: AccountId, window: Window) -> StoreResult<Admission> {
        let owner = owner.to_string();
        let rows: Vec<StepRow> = self
            .all(
                "wallet_step",
                sql::WALLET_STEP,
                vec![
                    text(&owner),
                    time(window.now),
                    time(window.since()),
                    number(window.max()),
                ],
            )
            .await?;
        if !rows.is_empty() {
            return Ok(Admission::Admitted(()));
        }
        let since: Option<CreatedRow> = self
            .first(
                "wallet_steps_since",
                sql::WALLET_STEPS_SINCE,
                vec![text(&owner)],
            )
            .await?;
        let since = since.map(|row| Timestamp::from_unix_ms(row.created_at));
        Ok(Admission::Refused(window.full(since)))
    }

    async fn ledger(&self, owner: AccountId, id: WalletId) -> StoreResult<Option<StoredLedger>> {
        let rows = self
            .all(
                "wallet_ledger",
                sql::WALLET_LEDGER,
                vec![text(&id.to_string()), text(&owner.to_string())],
            )
            .await?;
        Ok(records(rows)?.pop())
    }

    async fn ledgers(&self, owner: AccountId) -> StoreResult<Vec<StoredLedger>> {
        let rows: Vec<LedgerRow> = self
            .all(
                "wallet_ledgers",
                sql::WALLET_LEDGERS,
                vec![text(&owner.to_string())],
            )
            .await?;
        records(rows)
    }

    async fn save_ledger(
        &self,
        owner: AccountId,
        id: WalletId,
        revision: u32,
        ledger: &Ledger,
    ) -> StoreResult<bool> {
        let body = serde_json::to_string(ledger).map_err(|_| StoreError)?;
        let mut rest = body.as_str();
        let mut parts = Vec::new();
        while !rest.is_empty() {
            let at = rest.floor_char_boundary(rest.len().min(1024 * 1024));
            let (part, tail) = rest.split_at(at);
            parts.push(part);
            rest = tail;
        }
        let guard = || {
            vec![
                text(&id.to_string()),
                text(&owner.to_string()),
                number(revision),
            ]
        };
        let (head_body, overflow): (&str, &[&str]) = if parts.len() == 1 {
            (parts[0], &[])
        } else {
            ("", &parts)
        };
        let mut statements = Vec::with_capacity(overflow.len() + 2);
        let mut trim = guard();
        trim.push(number(
            i64::try_from(overflow.len() + 1).map_err(|_| StoreError)?,
        ));
        statements.push((sql::LEDGER_PART_TRIM, trim));
        for (index, part) in overflow.iter().enumerate() {
            let mut values = guard();
            values.extend([
                number(i64::try_from(index + 1).map_err(|_| StoreError)?),
                text(part),
            ]);
            statements.push((sql::LEDGER_PART_SAVE, values));
        }
        let mut head = guard();
        head.push(text(head_body));
        let last = statements.len();
        statements.push((sql::WALLET_LEDGER_SAVE, head));
        let results = self.batch("wallet_ledger_save", statements).await?;
        Ok(Self::changed(&results, last, "wallet_ledger_save")? == 1)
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

#[derive(Deserialize)]
struct BackfillJob {
    wallet_id: String,
    owner_id: String,
}

impl D1Store {
    /// Claim one migration job. An interrupted invocation releases its claim after the lease.
    pub(crate) async fn backfill_wallet(
        &self,
        services: &crate::wallets::WalletServices,
        now: Timestamp,
    ) -> StoreResult<()> {
        let Some(job): Option<BackfillJob> = self
            .first(
                "claim_wallet_backfill",
                sql::BACKFILL_CLAIM,
                vec![time(now), time(now + std::time::Duration::from_secs(120))],
            )
            .await?
        else {
            return Ok(());
        };
        let owner = AccountId::from_stored(&job.owner_id)?;
        let wallet = WalletId::from_stored(&job.wallet_id)?;
        match crate::wallets::advance_wallet(services, owner, wallet, now).await {
            Ok(sync) => {
                if sync.complete {
                    self.changes(
                        "finish_wallet_backfill",
                        sql::BACKFILL_FINISH,
                        vec![text(&job.wallet_id), text(&job.owner_id)],
                    )
                    .await?;
                }
                Ok(())
            }
            Err(_) => Err(StoreError),
        }
    }
}
