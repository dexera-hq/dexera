//! Test-only bridge: what the API answers for the archived reference scenario, with the production
//! accounting. Never linked into the API Worker.

use std::io;

use dexera_api::{
    clock::Timestamp,
    market::DataSource,
    portfolio::{PortfolioQuery, snapshot},
};
use serde::Deserialize;

#[path = "../tests/reference/mod.rs"]
mod reference;

#[derive(Deserialize)]
struct Input {
    fixture: reference::Scenario,
    query: PortfolioQuery,
}

fn main() {
    let Input { fixture, query } = serde_json::from_reader(io::stdin()).unwrap();
    let wallet = fixture.wallet();
    let wallets: Vec<_> = wallet.iter().collect();
    let now = Timestamp::from_unix_ms(1_800_000_000_000);
    let answer = snapshot(&wallets, DataSource::Hyperliquid, &query, now);
    println!("{}", serde_json::to_string(&answer.unwrap()).unwrap());
}
