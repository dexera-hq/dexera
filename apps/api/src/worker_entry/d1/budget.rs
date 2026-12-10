//! The budget ledgers' daily counts, in the account database (`budget`).

use async_trait::async_trait;
use serde::Deserialize;

use super::{D1Store, number, text};
use crate::{
    budget::{
        Ledger, WriteBudgetStore,
        sql::{ADD, MARK_SPENT, SPENT, SPENT_SINCE},
    },
    clock::CivilDate,
    store::StoreResult,
};

#[derive(Deserialize)]
struct CountRow {
    rows: i64,
}

fn count(row: Option<CountRow>) -> u64 {
    row.map_or(0, |row| u64::try_from(row.rows).unwrap_or(0))
}

#[async_trait]
impl WriteBudgetStore for D1Store {
    async fn spent(&self, day: CivilDate, ledger: Ledger) -> StoreResult<u64> {
        let values = vec![text(&day.to_string()), text(ledger.name())];
        Ok(count(
            self.first("write_budget_spent", SPENT, values).await?,
        ))
    }

    async fn spent_since(&self, since: CivilDate, ledger: Ledger) -> StoreResult<u64> {
        let values = vec![text(&since.to_string()), text(ledger.name())];
        Ok(count(
            self.first("write_budget_cycle", SPENT_SINCE, values)
                .await?,
        ))
    }

    async fn add(&self, day: CivilDate, ledger: Ledger, count_: u64) -> StoreResult<u64> {
        let added = i64::try_from(count_).unwrap_or(i64::MAX);
        let values = vec![text(&day.to_string()), text(ledger.name()), number(added)];
        Ok(count(self.first("write_budget_add", ADD, values).await?))
    }

    async fn mark_spent(&self, day: CivilDate, ledger: Ledger, budget: u64) -> StoreResult<()> {
        let budget = i64::try_from(budget).unwrap_or(i64::MAX);
        let values = vec![text(&day.to_string()), text(ledger.name()), number(budget)];
        self.changes("write_budget_mark_spent", MARK_SPENT, values)
            .await
            .map(|_| ())
    }
}
