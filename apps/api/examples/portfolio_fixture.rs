//! Test-only bridge: calculate browser reference scenarios with the production Rust service.
//! Never linked into the API Worker. Input is the archived 2026 fixture, not a provider contract.
use std::io::{self, Read};

use dexera_api::{
    clock::Timestamp,
    market::{DataSource, InstrumentId, InstrumentKind},
    portfolio::{
        MarkObservation, PortfolioExit, PortfolioPrices, PortfolioQuery, PortfolioRecords,
        PortfolioSide, PortfolioSource, TradeRecord,
        amount::{
            PortfolioAmount as Amount, PortfolioPrice as Price, PortfolioQuantity as Quantity,
        },
        calculate::calculate,
    },
};
use serde_json::{Value, json};

fn date(value: &Value) -> Timestamp {
    let text = value.as_str().expect("fixture date");
    assert_eq!(&text[..4], "2026");
    let month: usize = text[5..7].parse().unwrap();
    let day: i64 = text[8..10].parse().unwrap();
    let before = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334][month - 1];
    Timestamp::from_unix_ms(1_767_225_600_000 + (before + day - 1) * 86_400_000)
}
fn main() {
    let mut text = String::new();
    io::stdin().read_to_string(&mut text).unwrap();
    let input: Value = serde_json::from_str(&text).unwrap();
    let fixture = &input["fixture"];
    let query: PortfolioQuery = serde_json::from_value(input["query"].clone()).unwrap();
    let records = PortfolioRecords {
        source: PortfolioSource::Simulated,
        // The archived scenarios price nothing live; the browser shows no price notice.
        prices: PortfolioPrices {
            source: DataSource::Simulated,
            as_of_ms: Timestamp::from_unix_ms(0),
            stale: false,
        },
        opening_cash: Amount::new(fixture["initialBalanceCents"].as_i64().unwrap()).unwrap(),
        observations: fixture["points"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| MarkObservation {
                at: date(&p["date"]),
                prices: p["prices"]
                    .as_object()
                    .unwrap()
                    .iter()
                    .map(|(asset, value)| {
                        (
                            format!("{asset}-PERP"),
                            Price::new(value.as_i64().unwrap() * 1_000_000).unwrap(),
                        )
                    })
                    .collect(),
            })
            .collect(),
        trades: fixture["trades"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| TradeRecord {
                id: t["id"].as_str().unwrap().into(),
                asset: t["asset"].as_str().unwrap().into(),
                instrument: InstrumentId::of(
                    t["asset"].as_str().unwrap(),
                    "USD",
                    InstrumentKind::Perpetual,
                )
                .unwrap(),
                side: PortfolioSide::parse(t["side"].as_str().unwrap()).unwrap(),
                quantity: Quantity::new(t["quantityMicros"].as_i64().unwrap()).unwrap(),
                entry_at: date(&t["entryDate"]),
                entry_price: Price::new(t["entryPriceCents"].as_i64().unwrap() * 1_000_000)
                    .unwrap(),
                entry_fee: Amount::new(t["entryFeeCents"].as_i64().unwrap()).unwrap(),
                note: t["note"].as_str().unwrap().into(),
                exit: (!t["exit"].is_null()).then(|| PortfolioExit {
                    at_ms: date(&t["exit"]["date"]),
                    price: Price::new(t["exit"]["priceCents"].as_i64().unwrap() * 1_000_000)
                        .unwrap(),
                    fee: Some(Amount::new(t["exit"]["feeCents"].as_i64().unwrap()).unwrap()),
                }),
            })
            .collect(),
    };
    let output = match calculate(&records, &query, Timestamp::from_unix_ms(1_800_000_000_000)) {
        Ok(snapshot) => json!({"status": 200, "json": snapshot}),
        Err(_) => {
            json!({"status": 503, "json": {"error": {"code": "unavailable", "message": "Portfolio is unavailable right now. Try again later."}}})
        }
    };
    println!("{output}");
}
