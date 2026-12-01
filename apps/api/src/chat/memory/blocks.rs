//! Blocks in memory.

use async_trait::async_trait;

use super::{MemoryChat, MemoryChatStore};
use crate::{
    clock::Timestamp,
    moderation::blocks::{BlockRecord, BlockStore, Blocked},
    store::{AccountId, MessageId, StoreResult},
};

impl MemoryChat {
    pub(super) fn blocks(&self, owner: AccountId, blocked: AccountId) -> bool {
        self.blocks
            .iter()
            .any(|(by, who, _)| *by == owner && *who == blocked)
    }

    fn said_by(&self, author: AccountId) -> Vec<MessageId> {
        self.messages
            .iter()
            .filter(|stored| stored.message.author == author)
            .map(|stored| stored.id)
            .collect()
    }
}

#[async_trait]
impl BlockStore for MemoryChatStore {
    async fn block(
        &self,
        owner: AccountId,
        blocked: AccountId,
        now: Timestamp,
        max: u32,
    ) -> StoreResult<Blocked> {
        let mut state = self.available()?;
        if state.blocks(owner, blocked) {
            return Ok(Blocked::Done);
        }
        if owner == blocked || self.accounts.account(blocked).is_none() {
            return Ok(Blocked::Nobody);
        }
        let count = state.blocks.iter().filter(|(by, ..)| *by == owner).count();
        if count >= max as usize {
            return Ok(Blocked::Full);
        }
        state.blocks.push((owner, blocked, now));
        self.notifications
            .hide(owner, &state.said_by(blocked), true);
        Ok(Blocked::Done)
    }

    async fn unblock(&self, owner: AccountId, blocked: AccountId) -> StoreResult<()> {
        let mut state = self.available()?;
        state
            .blocks
            .retain(|(by, who, _)| (*by, *who) != (owner, blocked));
        self.notifications
            .hide(owner, &state.said_by(blocked), false);
        Ok(())
    }

    async fn blocks(&self, owner: AccountId) -> StoreResult<Vec<BlockRecord>> {
        let state = self.available()?;
        Ok(state
            .blocks
            .iter()
            .filter(|(by, ..)| *by == owner)
            .filter_map(|(_, who, at)| {
                let account = self.accounts.account(*who)?;
                Some(BlockRecord {
                    id: account.id,
                    name: account.username,
                    avatar: account.avatar,
                    at: *at,
                })
            })
            .collect())
    }
}
