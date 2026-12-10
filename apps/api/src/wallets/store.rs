//! Where linked wallets and the messages waiting to be signed live: the port, its records and an
//! in-memory adapter for tests. The D1 adapter is in `worker_entry`. Every read and write names
//! the owner, and nothing looks an address up across accounts.

use std::{
    collections::HashMap,
    sync::{Mutex, MutexGuard, PoisonError},
};

use async_trait::async_trait;

use super::{MAX_WALLETS, WalletName, ledger::Ledger, ownership::WalletAddress};
use crate::{
    clock::Timestamp,
    limits::{Admission, Window},
    store::{AccountId, ChallengeId, StoreError, StoreResult, WalletId},
};

/// A message waiting to be signed. Not `Debug`: its text holds the address.
#[derive(Clone, PartialEq, Eq)]
pub struct Challenge {
    pub id: ChallengeId,
    pub owner: AccountId,
    pub address: WalletAddress,
    /// Exactly what the wallet is asked to sign.
    pub message: String,
    pub created_at: Timestamp,
    pub expires_at: Timestamp,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WalletRecord {
    pub id: WalletId,
    pub address: WalletAddress,
    pub name: WalletName,
    pub linked_at: Timestamp,
    /// When ownership was last proved.
    pub verified_at: Timestamp,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Linked {
    Created(WalletRecord),
    /// The account had it already: only `verified_at` moved.
    Confirmed(WalletRecord),
    /// The account has the most wallets allowed.
    Full,
}

/// A wallet with what was read for it: nothing yet, or nothing this code can read, which is the
/// same.
#[derive(Clone)]
pub struct StoredLedger {
    pub wallet: WalletRecord,
    /// 0 before the first.
    pub revision: u32,
    pub ledger: Option<Ledger>,
}

/// A wallet something was read for.
#[derive(Clone, Copy)]
pub struct ReadWallet<'a> {
    pub wallet: &'a WalletRecord,
    pub ledger: &'a Ledger,
}

impl StoredLedger {
    pub fn read(&self) -> Option<ReadWallet<'_>> {
        let Self { wallet, ledger, .. } = self;
        ledger.as_ref().map(|ledger| ReadWallet {
            wallet,
            ledger: ledger.previous.as_deref().unwrap_or(ledger),
        })
    }
}

#[async_trait]
pub trait WalletStore: Send + Sync {
    /// Stores a message unless `window` is full, and forgets the owner's earlier unsigned ones.
    async fn create_challenge(
        &self,
        challenge: &Challenge,
        window: Window,
    ) -> StoreResult<Admission>;

    /// Takes the owner's unexpired message, which then can never be taken again, whatever the
    /// signature turns out to be. The address and text are erased.
    async fn take_challenge(
        &self,
        owner: AccountId,
        id: ChallengeId,
        now: Timestamp,
    ) -> StoreResult<Option<Challenge>>;

    /// Links an address whose ownership was just proved. The limit on wallets is checked in the
    /// same statement.
    async fn link(&self, owner: AccountId, wallet: &WalletRecord) -> StoreResult<Linked>;

    async fn rename(&self, owner: AccountId, id: WalletId, name: &WalletName) -> StoreResult<bool>;

    /// Deletes the wallet and everything read for it.
    async fn unlink(&self, owner: AccountId, id: WalletId) -> StoreResult<bool>;

    /// Takes one of the steps `window` allows the owner.
    async fn take_step(&self, owner: AccountId, window: Window) -> StoreResult<Admission>;

    /// The owner's wallet and what was read for it.
    async fn ledger(&self, owner: AccountId, id: WalletId) -> StoreResult<Option<StoredLedger>>;

    /// All of the owner's wallets and what was read for them, oldest wallet first.
    async fn ledgers(&self, owner: AccountId) -> StoreResult<Vec<StoredLedger>>;

    /// Replaces what was read at `revision`. False when another step got there first, or the wallet
    /// is gone.
    async fn save_ledger(
        &self,
        owner: AccountId,
        id: WalletId,
        revision: u32,
        ledger: &Ledger,
    ) -> StoreResult<bool>;

    /// Forgets messages made before `created_before`, signed or not.
    async fn delete_stale(&self, created_before: Timestamp) -> StoreResult<()>;
}

#[derive(Default)]
struct Memory {
    /// None once taken or replaced; the row stays to be counted.
    challenges: Vec<(AccountId, Timestamp, Option<Challenge>)>,
    wallets: Vec<(AccountId, WalletRecord)>,
    ledgers: HashMap<WalletId, (u32, String)>,
    steps: HashMap<AccountId, (Timestamp, u32)>,
    unavailable: bool,
    ledger_reads: usize,
}

#[derive(Default)]
pub struct MemoryWalletStore(Mutex<Memory>);

impl MemoryWalletStore {
    fn state(&self) -> StoreResult<MutexGuard<'_, Memory>> {
        let state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if state.unavailable {
            return Err(StoreError);
        }
        Ok(state)
    }

    /// How often anything read was asked for.
    pub fn ledger_reads(&self) -> usize {
        self.state().map_or(0, |state| state.ledger_reads)
    }

    /// How many ledgers are kept, to show what a disconnect leaves behind.
    pub fn kept_ledgers(&self) -> usize {
        self.state().map_or(0, |state| state.ledgers.len())
    }

    pub fn set_unavailable(&self, unavailable: bool) {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .unavailable = unavailable;
    }
}

#[async_trait]
impl WalletStore for MemoryWalletStore {
    async fn create_challenge(
        &self,
        challenge: &Challenge,
        window: Window,
    ) -> StoreResult<Admission> {
        let mut state = self.state()?;
        let times = state
            .challenges
            .iter()
            .filter(|(owner, ..)| *owner == challenge.owner)
            .map(|(_, at, _)| *at);
        if let Some(full) = window.of(times) {
            return Ok(Admission::Refused(full));
        }
        for (owner, _, pending) in &mut state.challenges {
            if *owner == challenge.owner {
                *pending = None;
            }
        }
        state.challenges.push((
            challenge.owner,
            challenge.created_at,
            Some(challenge.clone()),
        ));
        Ok(Admission::Admitted(()))
    }

    async fn take_challenge(
        &self,
        owner: AccountId,
        id: ChallengeId,
        now: Timestamp,
    ) -> StoreResult<Option<Challenge>> {
        let mut state = self.state()?;
        Ok(state
            .challenges
            .iter_mut()
            .find(|(account, _, pending)| {
                *account == owner
                    && pending
                        .as_ref()
                        .is_some_and(|pending| pending.id == id && pending.expires_at > now)
            })
            .and_then(|(_, _, pending)| pending.take()))
    }

    async fn link(&self, owner: AccountId, wallet: &WalletRecord) -> StoreResult<Linked> {
        let mut state = self.state()?;
        let mut own = state.wallets.iter_mut().filter(|(id, _)| *id == owner);
        if let Some((_, linked)) = own.find(|(_, linked)| linked.address == wallet.address) {
            linked.verified_at = wallet.verified_at;
            return Ok(Linked::Confirmed(linked.clone()));
        }
        let count = state.wallets.iter().filter(|(id, _)| *id == owner).count();
        if count >= MAX_WALLETS as usize {
            return Ok(Linked::Full);
        }
        state.wallets.push((owner, wallet.clone()));
        Ok(Linked::Created(wallet.clone()))
    }

    async fn rename(&self, owner: AccountId, id: WalletId, name: &WalletName) -> StoreResult<bool> {
        let mut state = self.state()?;
        let wallet = state
            .wallets
            .iter_mut()
            .find(|(account, wallet)| *account == owner && wallet.id == id);
        Ok(wallet.is_some_and(|(_, wallet)| {
            wallet.name = name.clone();
            true
        }))
    }

    async fn unlink(&self, owner: AccountId, id: WalletId) -> StoreResult<bool> {
        let mut state = self.state()?;
        let before = state.wallets.len();
        state
            .wallets
            .retain(|(account, wallet)| *account != owner || wallet.id != id);
        state.ledgers.remove(&id);
        Ok(state.wallets.len() < before)
    }

    async fn take_step(&self, owner: AccountId, window: Window) -> StoreResult<Admission> {
        let mut state = self.state()?;
        let (since, steps) = state.steps.entry(owner).or_insert((window.now, 0));
        if *since < window.since() {
            (*since, *steps) = (window.now, 0);
        }
        if *steps >= window.max() {
            return Ok(Admission::Refused(window.full(Some(*since))));
        }
        *steps += 1;
        Ok(Admission::Admitted(()))
    }

    async fn ledger(&self, owner: AccountId, id: WalletId) -> StoreResult<Option<StoredLedger>> {
        let ledgers = self.ledgers(owner).await?;
        Ok(ledgers.into_iter().find(|stored| stored.wallet.id == id))
    }

    async fn ledgers(&self, owner: AccountId) -> StoreResult<Vec<StoredLedger>> {
        let mut state = self.state()?;
        state.ledger_reads += 1;
        let own = state.wallets.iter().filter(|(id, _)| *id == owner);
        Ok(own
            .map(|(_, wallet)| {
                let stored = state.ledgers.get(&wallet.id);
                StoredLedger {
                    wallet: wallet.clone(),
                    revision: stored.map_or(0, |(revision, _)| *revision),
                    ledger: stored.and_then(|(_, body)| Ledger::from_stored(body)),
                }
            })
            .collect())
    }

    async fn save_ledger(
        &self,
        owner: AccountId,
        id: WalletId,
        revision: u32,
        ledger: &Ledger,
    ) -> StoreResult<bool> {
        let mut state = self.state()?;
        let owned = state
            .wallets
            .iter()
            .any(|(account, wallet)| *account == owner && wallet.id == id);
        let stored = state.ledgers.get(&id).map_or(0, |(revision, _)| *revision);
        if !owned || stored != revision {
            return Ok(false);
        }
        let body = serde_json::to_string(ledger).map_err(|_| StoreError)?;
        state.ledgers.insert(id, (revision + 1, body));
        Ok(true)
    }

    async fn delete_stale(&self, created_before: Timestamp) -> StoreResult<()> {
        self.state()?
            .challenges
            .retain(|(_, at, _)| *at >= created_before);
        Ok(())
    }
}
