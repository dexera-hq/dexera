//! Where linked wallets and the messages waiting to be signed live: the port, its records and an
//! in-memory adapter for tests. The D1 adapter is in `worker_entry`. Every read and write names
//! the owner, and nothing looks an address up across accounts.

use std::sync::{Mutex, MutexGuard, PoisonError};

use async_trait::async_trait;

use super::{MAX_WALLETS, ownership::WalletAddress};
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
    pub name: String,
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

    /// The owner's wallets, oldest first.
    async fn wallets(&self, owner: AccountId) -> StoreResult<Vec<WalletRecord>>;

    async fn rename(&self, owner: AccountId, id: WalletId, name: &str) -> StoreResult<bool>;

    /// Deletes the wallet and everything read for it.
    async fn unlink(&self, owner: AccountId, id: WalletId) -> StoreResult<bool>;

    /// Forgets messages made before `created_before`, signed or not.
    async fn delete_stale(&self, created_before: Timestamp) -> StoreResult<()>;
}

#[derive(Default)]
struct Memory {
    /// None once taken or replaced; the row stays to be counted.
    challenges: Vec<(AccountId, Timestamp, Option<Challenge>)>,
    wallets: Vec<(AccountId, WalletRecord)>,
    unavailable: bool,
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

    async fn wallets(&self, owner: AccountId) -> StoreResult<Vec<WalletRecord>> {
        Ok(self
            .state()?
            .wallets
            .iter()
            .filter(|(id, _)| *id == owner)
            .map(|(_, wallet)| wallet.clone())
            .collect())
    }

    async fn rename(&self, owner: AccountId, id: WalletId, name: &str) -> StoreResult<bool> {
        let mut state = self.state()?;
        let wallet = state
            .wallets
            .iter_mut()
            .find(|(account, wallet)| *account == owner && wallet.id == id);
        Ok(wallet.is_some_and(|(_, wallet)| {
            wallet.name = name.to_owned();
            true
        }))
    }

    async fn unlink(&self, owner: AccountId, id: WalletId) -> StoreResult<bool> {
        let mut state = self.state()?;
        let before = state.wallets.len();
        state
            .wallets
            .retain(|(account, wallet)| *account != owner || wallet.id != id);
        Ok(state.wallets.len() < before)
    }

    async fn delete_stale(&self, created_before: Timestamp) -> StoreResult<()> {
        self.state()?
            .challenges
            .retain(|(_, at, _)| *at >= created_before);
        Ok(())
    }
}
