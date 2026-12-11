use std::sync::Mutex;

use futures_util::future::BoxFuture;

use super::*;
use crate::market::{
    InstrumentKind,
    history::{
        self, Delisting, Expiry, FullReads, HistoryMode, MemoryMarketStore, StoredInstrument,
    },
};
use catalog::{
    KEEP_SPOT_VOLUME, LOW_VOLUME_GRACE, MIN_SPOT_VOLUME, SpotMeta, price_decimals, reconcile,
};

/// 2026-11-28T12:00:30Z.
const NOW: i64 = 1_795_867_230_000;
const MINUTE: i64 = 60_000;

/// A clock that a finished sleep advances, so streams run instantly. A sleep abandoned for a
/// message takes no time.
struct Steps(Arc<Mutex<i64>>);

impl Clock for Steps {
    fn now(&self) -> Timestamp {
        Timestamp::from_unix_ms(*self.0.lock().unwrap())
    }
}

impl Timer for Steps {
    fn sleep(&self, duration: Duration) -> BoxFuture<'static, ()> {
        let now = self.0.clone();
        Box::pin(async move {
            *now.lock().unwrap() += i64::try_from(duration.as_millis()).unwrap();
        })
    }
}

/// Answers info requests with the replies below and plays `messages` on the WebSocket.
#[derive(Default)]
struct Fake {
    requests: Mutex<Vec<Value>>,
    subscriptions: Mutex<Vec<Value>>,
    messages: Mutex<Vec<Result<String, ProviderError>>>,
    /// The icons Hyperliquid's app has; None when it cannot be reached.
    icons: Mutex<Option<HashMap<&'static str, &'static str>>>,
    icons_read: Mutex<Vec<String>>,
    /// Replaces the reply to requests of this type.
    reply: Mutex<HashMap<&'static str, Value>>,
}

impl Fake {
    fn count(&self, kind: &str) -> usize {
        self.requests
            .lock()
            .unwrap()
            .iter()
            .filter(|request| request["type"] == kind)
            .count()
    }
}

fn perpetuals() -> Value {
    let context = |mark: &str, previous: &str, volume: &str| {
        json!({
            "funding": "0.0000125", "openInterest": "35744.9", "prevDayPx": previous,
            "dayNtlVlm": "3340362367.61", "premium": "-0.0004", "oraclePx": mark,
            "markPx": mark, "midPx": mark, "impactPxs": [mark, mark], "dayBaseVlm": volume
        })
    };
    json!([
        {
            "universe": [
                { "szDecimals": 5, "name": "BTC", "maxLeverage": 40 },
                { "szDecimals": 1, "name": "MATIC", "maxLeverage": 20, "isDelisted": true },
                { "szDecimals": 0, "name": "kPEPE", "maxLeverage": 10 },
                { "szDecimals": 2, "name": "NEWCOIN", "maxLeverage": 3 }
            ],
            "marginTables": []
        },
        [
            context("59816.0", "60488.0", "54901.96704"),
            context("0.37621", "0.4", "10"),
            context("0.004291", "0.0041", "900000000"),
            // Listed today: no previous day price, no mid and no base volume.
            {
                "prevDayPx": "0.0", "dayNtlVlm": "1000.0", "markPx": "2.0",
                "midPx": null, "funding": "0", "openInterest": "1", "oraclePx": "2.0"
            }
        ]
    ])
}

fn spot() -> Value {
    let context = |coin: &str, mark: &str, notional: &str| {
        json!({
            "prevDayPx": "60.336", "dayNtlVlm": notional, "markPx": mark, "midPx": mark,
            "circulatingSupply": "1", "coin": coin, "totalSupply": "1", "dayBaseVlm": "944870.57"
        })
    };
    let token = |index: u32, name: &str, decimals: u8, full: Option<&str>| {
        json!({ "name": name, "szDecimals": decimals, "weiDecimals": 8, "index": index,
                "tokenId": "0x00", "isCanonical": false, "fullName": full })
    };
    json!([
        {
            "universe": [
                { "tokens": [1, 0], "name": "PURR/USDC", "index": 0, "isCanonical": true },
                { "tokens": [2, 0], "name": "@107", "index": 107, "isCanonical": false },
                { "tokens": [2, 3], "name": "@207", "index": 207, "isCanonical": false },
                { "tokens": [4, 0], "name": "@142", "index": 142, "isCanonical": false }
            ],
            "tokens": [
                token(0, "USDC", 8, None),
                token(1, "PURR", 0, None),
                token(2, "HYPE", 2, Some("Hyperliquid")),
                token(3, "USDT0", 2, Some("USDT0")),
                token(4, "UBTC", 5, Some("Unit Bitcoin"))
            ]
        },
        [
            context("PURR/USDC", "0.077484", "50000.0"),
            context("@107", "63.794", "60870208.13"),
            context("@207", "64.33", "151688.02"),
            context("@142", "59800.0", "32584159.08")
        ]
    ])
}

/// Candles every interval from `start` up to `end`, plus one before `start`, as Hyperliquid
/// may send. Prices rise by 1 per candle from 100.
fn candles(request: &Value) -> Value {
    let request = &request["req"];
    let label = request["interval"].as_str().unwrap().to_owned();
    let width = Interval::parse(&label).unwrap().millis();
    let (start, end) = (
        request["startTime"].as_i64().unwrap(),
        request["endTime"].as_i64().unwrap(),
    );
    let rows: Vec<Value> = (-1..)
        .map(|index| start + index * width)
        .take_while(|time| *time <= end)
        .map(|time| {
            let price = 100.0 + ((time - start) / width) as f64;
            json!({
                "t": time, "T": time + width - 1, "s": request["coin"], "i": request["interval"],
                "o": price.to_string(), "c": (price + 0.5).to_string(),
                "h": (price + 2.0).to_string(), "l": (price - 1.0).to_string(),
                "v": "12.5", "n": 10
            })
        })
        .collect();
    json!(rows)
}

#[async_trait]
impl Transport for Fake {
    async fn info(&self, request: Value) -> Result<String, ProviderError> {
        self.requests.lock().unwrap().push(request.clone());
        let kind = request["type"].as_str().unwrap_or_default();
        if let Some(reply) = self.reply.lock().unwrap().get(kind) {
            return Ok(reply.to_string());
        }
        Ok(match kind {
            "metaAndAssetCtxs" => perpetuals(),
            "spotMetaAndAssetCtxs" => spot(),
            "allMids" => json!({ "BTC": "59820.5", "@107": "63.9", "kPEPE": "0.0043" }),
            "candleSnapshot" => candles(&request),
            _ => return Err(ProviderError),
        }
        .to_string())
    }

    async fn icon(&self, name: &str) -> Result<Option<Vec<u8>>, ProviderError> {
        self.icons_read.lock().unwrap().push(name.to_owned());
        let icons = self.icons.lock().unwrap();
        let icons = icons.as_ref().ok_or(ProviderError)?;
        Ok(icons.get(name).map(|svg| svg.as_bytes().to_vec()))
    }

    fn subscribe(
        &self,
        subscriptions: Vec<Value>,
    ) -> BoxStream<'static, Result<String, ProviderError>> {
        self.subscriptions.lock().unwrap().extend(subscriptions);
        let messages = std::mem::take(&mut *self.messages.lock().unwrap());
        stream::iter(messages).chain(stream::pending()).boxed()
    }
}

fn market(fake: &Arc<Fake>) -> (HyperliquidMarket, Arc<Steps>) {
    let steps = Arc::new(Steps(Arc::new(Mutex::new(NOW))));
    (
        HyperliquidMarket::new(fake.clone(), steps.clone(), steps.clone()),
        steps,
    )
}

fn id(value: &str) -> InstrumentId {
    InstrumentId::parse(value).unwrap()
}

#[tokio::test]
async fn the_catalog_lists_live_perpetuals_then_traded_usdc_spot_markets() {
    let fake = Arc::new(Fake::default());
    let (market, _) = market(&fake);
    let instruments = market.instruments().await.unwrap();
    let ids: Vec<&str> = instruments.iter().map(|item| item.id.as_str()).collect();
    // No delisted perpetual, no thin or non-USDC spot market; spot by volume.
    assert_eq!(
        ids,
        [
            "BTC-PERP",
            "KPEPE-PERP",
            "NEWCOIN-PERP",
            "HYPE-USDC",
            "UBTC-USDC"
        ]
    );
    let btc = &instruments[0];
    assert_eq!(
        (btc.name.as_str(), btc.base.as_str(), btc.quote.as_str()),
        ("Bitcoin", "BTC", "USDC")
    );
    assert_eq!(btc.venue, "Hyperliquid");
    assert_eq!(btc.kind, InstrumentKind::Perpetual);
    assert_eq!(btc.price_decimals, 0);
    let pepe = &instruments[1];
    assert_eq!((pepe.base.as_str(), pepe.name.as_str()), ("kPEPE", "kPEPE"));
    assert_eq!(pepe.price_decimals, 6);
    let hype = &instruments[3];
    assert_eq!(hype.kind, InstrumentKind::Spot);
    assert_eq!(hype.name, "Hyperliquid");
    assert_eq!(hype.price_decimals, 3);
    assert_eq!(instruments[4].name, "Unit Bitcoin");
    assert_eq!(market.source(), DataSource::Hyperliquid);
}

/// Hyperliquid's catalog with the one letter perpetuals `S` and `W`.
fn one_letter_market(fake: &Fake) {
    let mut reply = perpetuals();
    for (coin, mark) in [("S", "0.02661"), ("W", "0.00874")] {
        let asset = json!({ "szDecimals": 1, "name": coin, "maxLeverage": 5 });
        reply[0]["universe"].as_array_mut().unwrap().push(asset);
        let mut context = reply[1][0].clone();
        context["markPx"] = json!(mark);
        context["midPx"] = json!(mark);
        reply[1].as_array_mut().unwrap().push(context);
    }
    fake.reply.lock().unwrap().insert("metaAndAssetCtxs", reply);
    fake.reply.lock().unwrap().insert(
        "allMids",
        json!({ "BTC": "59820.5", "S": "0.02662", "W": "0.00875" }),
    );
}

#[tokio::test]
async fn one_letter_markets_work_on_every_path() {
    let fake = Arc::new(Fake::default());
    one_letter_market(&fake);
    *fake.icons.lock().unwrap() = Some(
        ["S", "W"]
            .into_iter()
            .map(|name| (name, r#"<svg><path d="M0 0"/></svg>"#))
            .collect(),
    );
    let (market, _, store) = stored_market(&fake);
    for (value, coin, name) in [("S-PERP", "S", "Sonic"), ("W-PERP", "W", "Wormhole")] {
        let id = id(value);
        let instrument = market.instrument(&id).await.unwrap().unwrap();
        assert_eq!((instrument.base.as_str(), &*instrument.name), (coin, name));
        assert!(market.ticker(&id).await.unwrap().is_some(), "{value}");
        let candles = market
            .candles(&id, Interval::OneHour, None, 5)
            .await
            .unwrap()
            .unwrap();
        assert!(!candles.is_empty(), "{value}");
        fake.icons_read.lock().unwrap().clear();
        assert!(market.logo(&id).await.unwrap().is_some(), "{value}");
        assert_eq!(*fake.icons_read.lock().unwrap(), [coin]);
        fake.subscriptions.lock().unwrap().clear();
        let mut updates = market.updates(&id, Interval::OneMinute);
        assert!(updates.next().await.unwrap().is_ok(), "{value}");
        assert_eq!(fake.subscriptions.lock().unwrap()[0]["coin"], coin);
    }
    // The ingester stores the markets and their candles.
    for _ in 0..5 {
        let report = market.sync(HistoryMode::Lean).await;
        assert!(report.rows <= HistoryMode::Lean.row_budget());
    }
    let stored = store.instruments().await.unwrap();
    for value in ["S-PERP", "W-PERP"] {
        assert!(record(&stored, value).listed);
        assert!(!store.stored(&id(value), Interval::OneHour).is_empty());
    }
}

#[test]
fn a_stored_catalog_gains_the_one_letter_markets_once() {
    let fake = Fake::default();
    let start = Timestamp::from_unix_ms(NOW);
    let before = reconcile(&[], &snapshot_of(&fake), start);
    one_letter_market(&fake);
    let reply = fake.reply.lock().unwrap()["metaAndAssetCtxs"].clone();
    let snapshot = snapshot_from(reply, spot());
    let after = reconcile(&before, &snapshot, start);
    assert_eq!(after.len(), before.len() + 2);
    assert!(record(&after, "S-PERP").listed && record(&after, "W-PERP").listed);
    assert_eq!(reconcile(&after, &snapshot, start), after);
}

#[test]
fn price_decimals_keep_five_significant_figures_within_the_tick() {
    assert_eq!(price_decimals(59_816.0, 1), 0);
    assert_eq!(price_decimals(63.794, 6), 3);
    assert_eq!(price_decimals(0.077_484, 8), 6);
    assert_eq!(price_decimals(0.000_012_34, 6), 6);
    assert_eq!(price_decimals(0.000_000_012, 10), 8);
}

#[tokio::test]
async fn the_catalog_is_read_once_a_minute() {
    let fake = Arc::new(Fake::default());
    let (market, steps) = market(&fake);
    market.instruments().await.unwrap();
    market.instrument(&id("BTC-PERP")).await.unwrap().unwrap();
    assert_eq!(fake.count("metaAndAssetCtxs"), 1);
    assert_eq!(fake.count("spotMetaAndAssetCtxs"), 1);
    steps.sleep(CATALOG_TTL).await;
    market.instruments().await.unwrap();
    assert_eq!(fake.count("metaAndAssetCtxs"), 2);
}

#[tokio::test]
async fn malformed_replies_are_provider_errors_and_are_not_cached() {
    let fake = Arc::new(Fake::default());
    let mut broken = perpetuals();
    broken[1][0]["markPx"] = json!("NaN");
    fake.reply
        .lock()
        .unwrap()
        .insert("metaAndAssetCtxs", broken);
    let (market, _) = market(&fake);
    assert_eq!(market.instruments().await.unwrap_err(), ProviderError);
    fake.reply
        .lock()
        .unwrap()
        .insert("metaAndAssetCtxs", json!({ "error": "x" }));
    assert!(market.instruments().await.is_err());
    fake.reply.lock().unwrap().clear();
    assert_eq!(market.instruments().await.unwrap().len(), 5);
}

#[tokio::test]
async fn candles_page_back_through_the_requested_coin_and_interval() {
    let fake = Arc::new(Fake::default());
    let (market, _) = market(&fake);
    let candles = market
        .candles(&id("HYPE-USDC"), Interval::OneMinute, None, 5)
        .await
        .unwrap()
        .unwrap();
    let request = fake.requests.lock().unwrap().last().unwrap().clone();
    assert_eq!(request["req"]["coin"], "@107");
    assert_eq!(request["req"]["interval"], "1m");
    let forming = NOW.div_euclid(MINUTE) * MINUTE;
    assert_eq!(request["req"]["startTime"], forming - 4 * MINUTE);
    // The extra candle before the start is dropped.
    let times: Vec<i64> = candles
        .iter()
        .map(|candle| candle.time_ms.unix_ms())
        .collect();
    assert_eq!(
        times,
        (0..5)
            .map(|index| forming - (4 - index) * MINUTE)
            .collect::<Vec<_>>()
    );
    assert_eq!(candles[0].open, 100.0);
    assert_eq!(candles[0].volume, 12.5);

    let older = market
        .candles(
            &id("HYPE-USDC"),
            Interval::OneMinute,
            Some(Timestamp::from_unix_ms(times[0])),
            3,
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(older.last().unwrap().time_ms.unix_ms(), times[0] - MINUTE);
    assert_eq!(older.len(), 3);
    assert_eq!(
        market
            .candles(&id("ETH-PERP"), Interval::OneMinute, None, 5)
            .await,
        Ok(None)
    );
}

#[tokio::test]
async fn inconsistent_candles_are_refused() {
    let fake = Arc::new(Fake::default());
    fake.reply.lock().unwrap().insert(
        "candleSnapshot",
        json!([{ "t": NOW - MINUTE, "s": "BTC", "i": "1m", "o": "10", "c": "11",
                 "h": "10.5", "l": "9", "v": "1" }]),
    );
    let (market, _) = market(&fake);
    assert!(
        market
            .candles(&id("BTC-PERP"), Interval::OneMinute, None, 5)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn tickers_combine_mids_daily_statistics_and_the_hourly_range() {
    let fake = Arc::new(Fake::default());
    let (market, _) = market(&fake);
    let ticker = market.ticker(&id("BTC-PERP")).await.unwrap().unwrap();
    assert_eq!(ticker.time_ms.unix_ms(), NOW);
    assert_eq!(ticker.last, 59_820.5);
    assert_eq!(ticker.open_24h, 60_488.0);
    assert_eq!(ticker.volume_24h, 54_901.967_04);
    // The fake's hourly candles span 99 to 126; the last price is above them.
    assert_eq!(ticker.low_24h, 99.0);
    assert_eq!(ticker.high_24h, 59_820.5);

    // A market listed today: mark price, no change, volume from notional.
    let new = market.ticker(&id("NEWCOIN-PERP")).await.unwrap().unwrap();
    assert_eq!((new.last, new.open_24h, new.volume_24h), (2.0, 2.0, 500.0));
    assert_eq!(market.ticker(&id("ETH-PERP")).await, Ok(None));
}

#[tokio::test]
async fn quotes_read_prices_from_the_mid_prices_alone() {
    let fake = Arc::new(Fake::default());
    let (market, steps) = market(&fake);
    let ids = [
        id("BTC-PERP"),
        id("HYPE-USDC"),
        id("KPEPE-PERP"),
        id("ETH-PERP"),
    ];
    let quotes = market.quotes(&ids, &[]).await;
    assert_eq!(
        quotes.prices,
        HashMap::from([
            (id("BTC-PERP"), 59_820.5),
            (id("HYPE-USDC"), 63.9),
            (id("KPEPE-PERP"), 0.0043),
        ])
    );
    assert!(quotes.tickers.is_empty());
    assert_eq!(fake.count("allMids"), 1);
    // Without a store the catalog is derived from both catalog reads, once a minute, as before.
    assert_eq!(fake.count("metaAndAssetCtxs"), 1);
    steps.sleep(MIDS_TTL).await;
    market.quotes(&ids, &[]).await;
    assert_eq!(fake.count("allMids"), 2);
    assert_eq!(fake.count("metaAndAssetCtxs"), 1);
    assert_eq!(fake.count("candleSnapshot"), 0);
}

/// A market as a new invocation of the alert job reads it: the ingester has stored the catalog.
async fn job_market(fake: &Arc<Fake>) -> (HyperliquidMarket, Arc<MemoryMarketStore>) {
    let (ingester, steps, store) = stored_market(fake);
    ingester.sync(HistoryMode::Lean).await;
    fake.requests.lock().unwrap().clear();
    let market =
        HyperliquidMarket::new(fake.clone(), steps.clone(), steps).with_store(store.clone());
    (market, store)
}

#[tokio::test]
async fn quotes_read_only_the_watched_markets_rows_and_the_statistics_they_need() {
    let fake = Arc::new(Fake::default());
    let (market, store) = job_market(&fake).await;
    let reads = store.full_reads().catalog;
    // Prices alone: the mid prices, and no statistics.
    let quotes = market.quotes(&[id("BTC-PERP"), id("HYPE-USDC")], &[]).await;
    assert_eq!(quotes.prices[&id("BTC-PERP")], 59_820.5);
    assert_eq!(quotes.prices[&id("HYPE-USDC")], 63.9);
    assert_eq!(store.full_reads().catalog, reads);
    assert_eq!(fake.count("allMids"), 1);
    assert_eq!(fake.count("metaAndAssetCtxs"), 0);
    assert_eq!(fake.count("spotMetaAndAssetCtxs"), 0);

    // A perpetual's ticker reads the perpetuals' statistics, and not the spot markets'.
    let quotes = market.quotes(&[], &[id("BTC-PERP")]).await;
    let btc = quotes.tickers[&id("BTC-PERP")];
    assert_eq!((btc.last, btc.open_24h), (59_820.5, 60_488.0));
    // No day range is read: it is the last price.
    assert_eq!((btc.low_24h, btc.high_24h), (59_820.5, 59_820.5));
    let perpetual = btc.perpetual.unwrap();
    assert_eq!(perpetual.funding_rate, 0.000_012_5);
    assert_eq!(perpetual.max_leverage, Some(40));
    assert_eq!(fake.count("metaAndAssetCtxs"), 1);
    assert_eq!(fake.count("spotMetaAndAssetCtxs"), 0);

    // A spot market's ticker reads the spot markets' statistics alone.
    let quotes = market.quotes(&[], &[id("HYPE-USDC")]).await;
    let hype = quotes.tickers[&id("HYPE-USDC")];
    assert_eq!((hype.last, hype.volume_24h), (63.9, 944_870.57));
    assert_eq!(hype.perpetual, None);
    assert_eq!(fake.count("metaAndAssetCtxs"), 1);
    assert_eq!(fake.count("spotMetaAndAssetCtxs"), 1);

    // The recent minutes of a watched market read no catalog either.
    let candles = market
        .candles(&id("BTC-PERP"), Interval::OneMinute, None, 5)
        .await
        .unwrap()
        .unwrap();
    assert!(!candles.is_empty());
    assert_eq!(store.full_reads().catalog, reads);
    assert_eq!(fake.count("candleSnapshot"), 1);
}

#[tokio::test]
async fn a_price_with_no_mid_comes_from_its_statistics() {
    let fake = Arc::new(Fake::default());
    let (market, _) = job_market(&fake).await;
    // Listed today, with no mid price: its mark.
    let quotes = market.quotes(&[id("NEWCOIN-PERP")], &[]).await;
    assert_eq!(quotes.prices[&id("NEWCOIN-PERP")], 2.0);
    assert_eq!(fake.count("metaAndAssetCtxs"), 1);
    assert_eq!(fake.count("spotMetaAndAssetCtxs"), 0);
}

#[tokio::test]
async fn quotes_leave_out_delisted_markets_and_fail_without_mid_prices() {
    let fake = Arc::new(Fake::default());
    let (market, store) = job_market(&fake).await;
    let mut btc = store
        .instruments_of(&[id("BTC-PERP")])
        .await
        .unwrap()
        .remove(0);
    btc.listed = false;
    store.save_instruments(&[btc], false).await.unwrap();
    let ids = [id("BTC-PERP"), id("KPEPE-PERP")];
    let quotes = market.quotes(&ids, &ids).await;
    assert_eq!(
        quotes.prices.keys().collect::<Vec<_>>(),
        [&id("KPEPE-PERP")]
    );
    assert_eq!(
        quotes.tickers.keys().collect::<Vec<_>>(),
        [&id("KPEPE-PERP")]
    );

    // The statistics failing leaves the prices with a mid.
    let fake = Arc::new(Fake::default());
    let (market, _) = job_market(&fake).await;
    fake.reply
        .lock()
        .unwrap()
        .insert("metaAndAssetCtxs", json!({ "not": "a reply" }));
    let quotes = market.quotes(&ids, &ids).await;
    assert_eq!(quotes.prices.len(), 2);
    assert!(quotes.tickers.is_empty());

    // No mid prices: nothing, which the job reads as the source being down.
    let fake = Arc::new(Fake::default());
    let (market, _) = job_market(&fake).await;
    fake.reply
        .lock()
        .unwrap()
        .insert("allMids", json!(["not", "a", "reply"]));
    assert!(market.quotes(&ids, &ids).await.is_empty());
}

#[tokio::test]
async fn quotes_keep_the_rows_they_read_for_a_minute_and_never_read_the_catalog_for_unknown_markets()
 {
    let fake = Arc::new(Fake::default());
    let (market, store) = job_market(&fake).await;
    let (catalog, targeted) = (store.full_reads().catalog, store.targeted_reads());
    let ids = [id("BTC-PERP"), id("KPEPE-PERP")];
    market.quotes(&ids, &[]).await;
    assert_eq!(store.targeted_reads(), targeted + 1);
    // Within the minute only the markets not read yet are read.
    market.quotes(&ids, &[]).await;
    assert_eq!(store.targeted_reads(), targeted + 1);
    let quotes = market.quotes(&[id("BTC-PERP"), id("HYPE-USDC")], &[]).await;
    assert_eq!(quotes.prices.len(), 2);
    assert_eq!(store.targeted_reads(), targeted + 2);
    // A market the stored catalog does not have is left out, without reading the catalog.
    let quotes = market.quotes(&[id("ETH-PERP")], &[id("ETH-PERP")]).await;
    assert!(quotes.is_empty());
    assert_eq!(store.full_reads().catalog, catalog);

    // Before the ingester's first catalog, the markets come from Hyperliquid's.
    let fake = Arc::new(Fake::default());
    let (_, steps, store) = stored_market(&fake);
    let market =
        HyperliquidMarket::new(fake.clone(), steps.clone(), steps).with_store(store.clone());
    let quotes = market.quotes(&[id("BTC-PERP")], &[]).await;
    assert_eq!(quotes.prices[&id("BTC-PERP")], 59_820.5);
    assert_eq!(fake.count("metaAndAssetCtxs"), 1);
}

#[tokio::test]
async fn rows_read_one_by_one_are_forgotten_when_the_catalog_changes() {
    let fake = Arc::new(Fake::default());
    let (market, store) = job_market(&fake).await;
    market.quotes(&[id("BTC-PERP")], &[]).await;
    let mut btc = store
        .instruments_of(&[id("BTC-PERP")])
        .await
        .unwrap()
        .remove(0);
    btc.listed = false;
    store.save_instruments(&[btc], false).await.unwrap();
    // Reading the catalog finds it changed, and with it the market read before.
    assert_eq!(market.inner.cache().entries.len(), 1);
    market.instruments().await.unwrap();
    assert!(market.inner.cache().entries.is_empty());
    assert!(market.quotes(&[id("BTC-PERP")], &[]).await.is_empty());
}

#[test]
fn a_spot_context_without_its_coin_fails_the_whole_reply() {
    let mut spot = spot();
    spot[1][0].as_object_mut().unwrap().remove("coin");
    let (meta, contexts): (SpotMeta, Vec<AssetContext>) = serde_json::from_value(spot).unwrap();
    assert!(catalog::spot_statistics(&contexts).is_err());
    let perpetuals = serde_json::from_value(perpetuals()).unwrap();
    assert!(Snapshot::parse(perpetuals, (meta, contexts)).is_err());
}

#[test]
fn a_live_perpetual_s_statistics_win_over_a_delisted_one_with_its_coin() {
    let mut perpetuals = perpetuals();
    let universe = perpetuals[0]["universe"].as_array_mut().unwrap();
    // A delisted BTC after the live one, and a live MATIC after the delisted one.
    universe.push(json!({ "szDecimals": 5, "name": "BTC", "maxLeverage": 3, "isDelisted": true }));
    universe.push(json!({ "szDecimals": 1, "name": "MATIC", "maxLeverage": 5 }));
    let contexts = perpetuals[1].as_array_mut().unwrap();
    let mut stale = contexts[0].clone();
    stale["markPx"] = json!("1.0");
    contexts.push(stale);
    let mut live = contexts[1].clone();
    live["markPx"] = json!("0.5");
    contexts.push(live);
    let statistics =
        catalog::perpetual_statistics(serde_json::from_value(perpetuals).unwrap()).unwrap();
    assert_eq!(statistics["BTC"].mark, 59_816.0);
    assert_eq!(statistics["MATIC"].mark, 0.5);
}

#[tokio::test]
async fn last_prices_read_no_candles() {
    let fake = Arc::new(Fake::default());
    let (market, _) = market(&fake);
    let ids = [id("BTC-PERP"), id("NEWCOIN-PERP"), id("ETH-PERP")];
    let prices = market.last_prices(&ids).await;
    assert_eq!(prices.len(), 2);
    let btc = prices[&id("BTC-PERP")];
    assert_eq!((btc.last, btc.open_24h), (59_820.5, 60_488.0));
    assert_eq!(btc.time_ms.unix_ms(), NOW);
    // Listed today: no previous day price, so no change.
    assert_eq!(prices[&id("NEWCOIN-PERP")].change_24h(), 0.0);
    assert_eq!(fake.count("candleSnapshot"), 0);
    market.last_prices(&ids).await;
    assert_eq!(fake.count("allMids"), 1);
    assert_eq!(fake.count("metaAndAssetCtxs"), 1);
}

fn candle_message(
    coin: &str,
    time: i64,
    close: &str,
    volume: &str,
) -> Result<String, ProviderError> {
    Ok(json!({
        "channel": "candle",
        "data": { "t": time, "T": time + MINUTE - 1, "s": coin, "i": "1m",
                  "o": "59000", "c": close, "h": "60500", "l": "58900", "v": volume, "n": 3 }
    })
    .to_string())
}

fn context_message(coin: &str, mid: &str) -> Result<String, ProviderError> {
    Ok(json!({
        "channel": "activeAssetCtx",
        "data": { "coin": coin, "ctx": {
            "prevDayPx": "60000.0", "dayNtlVlm": "1", "markPx": mid, "midPx": mid,
            "dayBaseVlm": "60000.5", "funding": "0", "openInterest": "1", "oraclePx": mid
        } }
    })
    .to_string())
}

#[tokio::test]
async fn updates_follow_the_socket_once_a_second() {
    let fake = Arc::new(Fake::default());
    let forming = NOW.div_euclid(MINUTE) * MINUTE;
    *fake.messages.lock().unwrap() = vec![
        Ok(r#"{"channel":"subscriptionResponse","data":{}}"#.to_owned()),
        candle_message("BTC", forming, "59900", "4"),
        candle_message("ETH", forming, "1", "1"),
        context_message("BTC", "59950.0"),
        candle_message("BTC", forming + MINUTE, "59960", "0.5"),
    ];
    let (market, _) = market(&fake);
    let updates: Vec<MarketUpdate> = market
        .updates(&id("BTC-PERP"), Interval::OneMinute)
        .take(2)
        .map(Result::unwrap)
        .collect()
        .await;
    assert_eq!(
        *fake.subscriptions.lock().unwrap(),
        [
            json!({ "type": "candle", "coin": "BTC", "interval": "1m" }),
            json!({ "type": "activeAssetCtx", "coin": "BTC" })
        ]
    );
    // The first update is the snapshot, sent at once.
    let first = &updates[0];
    assert_eq!(first.candle.time_ms.unix_ms(), forming);
    assert_eq!(first.candle.close, 100.5);
    assert_eq!(first.ticker.last, 59_820.5);
    assert_eq!(first.closed, None);
    // A second later: the socket's messages, with the minute that closed.
    let second = &updates[1];
    assert_eq!(second.ticker.time_ms.unix_ms(), NOW + 1_000);
    let closed = second.closed.unwrap();
    assert_eq!(
        (closed.time_ms.unix_ms(), closed.close),
        (forming, 59_900.0)
    );
    assert_eq!(second.candle.time_ms.unix_ms(), forming + MINUTE);
    assert_eq!(second.ticker.last, 59_950.0);
    assert_eq!(second.ticker.open_24h, 60_000.0);
    assert_eq!(second.ticker.volume_24h, 60_000.5);
    assert_eq!(second.ticker.high_24h, 60_500.0);
}

#[tokio::test]
async fn a_socket_error_ends_the_updates_with_an_error() {
    for failure in [
        Err(ProviderError),
        Ok(r#"{"channel":"error","data":"Invalid subscription"}"#.to_owned()),
        candle_message("BTC", NOW, "1", "-1"),
    ] {
        let fake = Arc::new(Fake::default());
        *fake.messages.lock().unwrap() = vec![failure];
        let (market, _) = market(&fake);
        let updates: Vec<_> = market
            .updates(&id("BTC-PERP"), Interval::OneMinute)
            .collect()
            .await;
        assert!(updates[0].is_ok());
        assert_eq!(updates[1..], [Err(ProviderError)]);
    }
}

#[tokio::test]
async fn a_silent_socket_ends_the_updates() {
    let fake = Arc::new(Fake::default());
    let (market, steps) = market(&fake);
    let updates: Vec<_> = market
        .updates(&id("BTC-PERP"), Interval::OneMinute)
        .collect()
        .await;
    assert_eq!(updates.last(), Some(&Err(ProviderError)));
    assert_eq!(updates.len() as u64, STREAM_SILENCE.as_secs() + 1);
    assert_eq!(
        steps.now().unix_ms(),
        NOW + STREAM_SILENCE.as_millis() as i64
    );
}

#[tokio::test]
async fn updates_for_an_unknown_market_or_an_outage_are_an_error() {
    let fake = Arc::new(Fake::default());
    let (market, _) = market(&fake);
    let updates: Vec<_> = market
        .updates(&id("ETH-PERP"), Interval::OneMinute)
        .collect()
        .await;
    assert_eq!(updates, [Err(ProviderError)]);
    assert!(fake.subscriptions.lock().unwrap().is_empty());
}

fn stored_market(fake: &Arc<Fake>) -> (HyperliquidMarket, Arc<Steps>, Arc<MemoryMarketStore>) {
    let (market, steps) = market(fake);
    let store = Arc::new(MemoryMarketStore::default());
    (market.with_store(store.clone()), steps, store)
}

fn snapshot_from(perpetuals: Value, spot: Value) -> Snapshot {
    Snapshot::parse(
        serde_json::from_value(perpetuals).unwrap(),
        serde_json::from_value(spot).unwrap(),
    )
    .unwrap()
}

fn snapshot_of(_: &Fake) -> Snapshot {
    snapshot_from(perpetuals(), spot())
}

/// The spot snapshot with HYPE-USDC (`@107`) trading `volume` a day.
fn hype_volume(volume: f64) -> Snapshot {
    let mut spot = spot();
    spot[1][1]["dayNtlVlm"] = json!(volume.to_string());
    snapshot_from(perpetuals(), spot)
}

fn record<'a>(records: &'a [StoredInstrument], value: &str) -> &'a StoredInstrument {
    records
        .iter()
        .find(|record| record.instrument.id.as_str() == value)
        .unwrap()
}

#[test]
fn spot_markets_join_at_one_volume_and_leave_after_a_week_below_a_lower_one() {
    let start = Timestamp::from_unix_ms(NOW);
    let records = reconcile(&[], &snapshot_of(&Fake::default()), start);
    // Never listed: neither the thin PURR market nor the delisted perpetual is stored.
    let ids: Vec<&str> = records.iter().map(|r| r.instrument.id.as_str()).collect();
    assert_eq!(
        ids,
        [
            "BTC-PERP",
            "KPEPE-PERP",
            "NEWCOIN-PERP",
            "HYPE-USDC",
            "UBTC-USDC"
        ]
    );
    assert!(records.iter().all(|r| r.listed && r.listed_at == start));
    assert_eq!(
        records.iter().map(|r| r.position).collect::<Vec<_>>(),
        [0, 1, 2, 3, 4]
    );

    // Between the two levels, a listed market stays without a countdown.
    let between = (KEEP_SPOT_VOLUME + MIN_SPOT_VOLUME) / 2.0;
    let records = reconcile(&records, &hype_volume(between), start);
    let hype = record(&records, "HYPE-USDC");
    assert!(hype.listed && hype.low_volume_since.is_none());

    // Below the lower level the week starts, and ends with the market delisted.
    let low = KEEP_SPOT_VOLUME / 2.0;
    let records = reconcile(&records, &hype_volume(low), start);
    assert_eq!(record(&records, "HYPE-USDC").low_volume_since, Some(start));
    let almost = start + LOW_VOLUME_GRACE - Duration::from_secs(1);
    let records = reconcile(&records, &hype_volume(low), almost);
    assert!(record(&records, "HYPE-USDC").listed);
    let after = start + LOW_VOLUME_GRACE;
    let records = reconcile(&records, &hype_volume(low), after);
    let hype = record(&records, "HYPE-USDC");
    assert!(!hype.listed);
    assert_eq!(hype.delisted_at, Some(after));

    // Between the levels is not enough to return; the entry level is.
    let records = reconcile(&records, &hype_volume(between), after);
    assert!(!record(&records, "HYPE-USDC").listed);
    let records = reconcile(&records, &hype_volume(MIN_SPOT_VOLUME), after);
    let hype = record(&records, "HYPE-USDC");
    assert!(hype.listed && hype.delisted_at.is_none());
    assert_eq!(hype.listed_at, start);
}

#[test]
fn delisted_and_vanished_markets_stay_stored_as_delisted() {
    let start = Timestamp::from_unix_ms(NOW);
    let records = reconcile(&[], &snapshot_of(&Fake::default()), start);
    let mut perpetuals = perpetuals();
    // Hyperliquid delists Bitcoin, and NEWCOIN disappears entirely.
    perpetuals[0]["universe"][0]["isDelisted"] = json!(true);
    perpetuals[0]["universe"].as_array_mut().unwrap().pop();
    perpetuals[1].as_array_mut().unwrap().pop();
    let snapshot = snapshot_from(perpetuals, spot());
    let later = start + Duration::from_secs(60);
    let records = reconcile(&records, &snapshot, later);
    for id in ["BTC-PERP", "NEWCOIN-PERP"] {
        let record = record(&records, id);
        assert!(!record.listed, "{id}");
        assert_eq!(record.delisted_at, Some(later));
    }
    // The listed markets are numbered again from the start.
    assert_eq!(record(&records, "KPEPE-PERP").position, 0);
    // A later run keeps the first delisting time.
    let records = reconcile(&records, &snapshot, later + Duration::from_secs(60));
    assert_eq!(record(&records, "BTC-PERP").delisted_at, Some(later));
}

const HOUR: i64 = 60 * MINUTE;

/// Runs the ingester once a minute, `runs` times.
async fn sync_minutes(market: &HyperliquidMarket, steps: &Steps, mode: HistoryMode, runs: usize) {
    for _ in 0..runs {
        let report = market.sync(mode).await;
        assert!(report.weight <= SYNC_BUDGET, "{report:?}");
        assert!(report.rows <= mode.row_budget(), "{report:?}");
        steps.sleep(Duration::from_secs(60)).await;
    }
}

fn contiguous(candles: &[Candle], width: i64) -> bool {
    candles
        .windows(2)
        .all(|pair| pair[1].time_ms.unix_ms() - pair[0].time_ms.unix_ms() == width)
}

#[tokio::test]
async fn the_ingester_stores_the_catalog_and_copies_forward_within_its_budgets() {
    let fake = Arc::new(Fake::default());
    let (market, steps, store) = stored_market(&fake);
    let report = market.sync(HistoryMode::Lean).await;
    assert_eq!(report.instruments, 5);
    assert!(report.weight <= SYNC_BUDGET);
    assert!(report.rows <= HistoryMode::Lean.row_budget());
    assert!(report.copies >= 1);
    // Forward only: the first copy is the latest closed candle, not Hyperliquid's window.
    let btc = id("BTC-PERP");
    let hour = NOW.div_euclid(HOUR) * HOUR;
    let stored = store.stored(&btc, Interval::OneHour);
    assert_eq!(stored.len(), 1);
    assert_eq!(
        stored[0].time_ms.unix_ms(),
        hour - HOUR,
        "the forming candle is not stored"
    );

    // The next minute copies more without reading the catalog again.
    let catalog_reads = fake.count("metaAndAssetCtxs");
    steps.sleep(Duration::from_secs(60)).await;
    let report = market.sync(HistoryMode::Lean).await;
    assert_eq!(report.instruments, 0);
    assert!(report.copies >= 1);
    assert_eq!(fake.count("metaAndAssetCtxs"), catalog_reads);

    // Once every pair is copied, nothing is due until its cadence passes.
    sync_minutes(&market, &steps, HistoryMode::Lean, 10).await;
    assert_eq!(market.sync(HistoryMode::Lean).await.copies, 0);
    steps.sleep(cadence(Interval::OneHour)).await;
    sync_minutes(&market, &steps, HistoryMode::Lean, 10).await;
    // Six hours later the copy continues from where it ended: no gap, nothing twice.
    let stored = store.stored(&btc, Interval::OneHour);
    assert_eq!(stored.len(), 7);
    assert!(contiguous(&stored, HOUR));
}

#[tokio::test]
async fn once_every_pair_was_copied_a_run_reads_no_catalog_or_sync_records() {
    let fake = Arc::new(Fake::default());
    let (market, steps, store) = stored_market(&fake);
    sync_minutes(&market, &steps, HistoryMode::Lean, 10).await;
    let read = store.full_reads();
    // Every fifth run reads the catalog; none reads every sync record.
    sync_minutes(&market, &steps, HistoryMode::Lean, 60).await;
    assert_eq!(
        store.full_reads(),
        FullReads {
            catalog: read.catalog + 12,
            ..read
        }
    );
    // What is due is still found: six hours later every pair is copied again.
    steps.sleep(cadence(Interval::OneHour)).await;
    let mut copies = 0;
    for _ in 0..10 {
        copies += market.sync(HistoryMode::Lean).await.copies;
        steps.sleep(Duration::from_secs(60)).await;
    }
    let pairs = 3 * market.instruments().await.unwrap().len();
    assert_eq!(copies, pairs);
    assert_eq!(store.full_reads().syncs, read.syncs);

    // Another mode stores other intervals, which were never copied.
    sync_minutes(&market, &steps, HistoryMode::Full, 10).await;
    let hour = store.stored(&id("BTC-PERP"), Interval::OneMinute);
    assert!(!hour.is_empty());
    let syncs = store.full_reads().syncs;
    sync_minutes(&market, &steps, HistoryMode::Full, 10).await;
    assert_eq!(store.full_reads().syncs, syncs);

    // The daily cleanup has the next run check every pair once.
    assert_eq!(
        history::expire(&*store, steps.now(), 1_000).await.unwrap(),
        Expiry::Done
    );
    sync_minutes(&market, &steps, HistoryMode::Full, 10).await;
    assert_eq!(store.full_reads().syncs, syncs + 1);
}

#[tokio::test]
async fn a_market_listed_later_is_copied_at_once() {
    let fake = Arc::new(Fake::default());
    let (market, steps, store) = stored_market(&fake);
    sync_minutes(&market, &steps, HistoryMode::Lean, 11).await;
    let mut records = store.instruments().await.unwrap();
    let btc = records
        .iter_mut()
        .find(|record| record.instrument.id == id("BTC-PERP"))
        .unwrap();
    btc.instrument.id = id("LATER-PERP");
    let later = btc.clone();
    // As a catalog run saves a market that was not listed before.
    store.save_instruments(&[later], true).await.unwrap();
    market.sync(HistoryMode::Lean).await;
    assert!(
        !store
            .stored(&id("LATER-PERP"), Interval::OneHour)
            .is_empty()
    );
}

#[tokio::test]
async fn the_stored_catalog_is_read_again_only_when_it_changed() {
    let fake = Arc::new(Fake::default());
    let (market, steps, store) = stored_market(&fake);
    market.sync(HistoryMode::Lean).await;
    market.instruments().await.unwrap();
    let reads = store.full_reads().catalog;
    for _ in 0..5 {
        steps.sleep(CATALOG_TTL).await;
        market.instruments().await.unwrap();
    }
    assert_eq!(store.full_reads().catalog, reads);
    // Another isolate's ingester delists a market.
    let mut records = store.instruments().await.unwrap();
    let btc = records
        .iter_mut()
        .find(|record| record.instrument.id == id("BTC-PERP"))
        .unwrap();
    btc.listed = false;
    let btc = btc.clone();
    store.save_instruments(&[btc], false).await.unwrap();
    steps.sleep(CATALOG_TTL).await;
    assert_eq!(market.instrument(&id("BTC-PERP")).await, Ok(None));
}

#[tokio::test]
async fn lean_history_stores_only_the_hourly_and_longer_intervals() {
    let fake = Arc::new(Fake::default());
    let (market, steps, store) = stored_market(&fake);
    sync_minutes(&market, &steps, HistoryMode::Lean, 30).await;
    let btc = id("BTC-PERP");
    for &interval in Interval::ALL {
        assert_eq!(
            store.stored(&btc, interval).is_empty(),
            !HistoryMode::Lean.stores(interval),
            "{interval:?}"
        );
    }
    assert!(!HistoryMode::Lean.stores(Interval::FifteenMinutes));
    // Full history stores every interval, again forward from the latest closed candle.
    let (market, steps, store) = stored_market(&fake);
    sync_minutes(&market, &steps, HistoryMode::Full, 30).await;
    for &interval in Interval::ALL {
        assert_eq!(store.stored(&btc, interval).len(), 1, "{interval:?}");
    }
}

#[tokio::test]
async fn a_copy_larger_than_the_row_budget_goes_on_over_later_runs() {
    let fake = Arc::new(Fake::default());
    let (market, steps, store) = stored_market(&fake);
    let btc = id("BTC-PERP");
    // The last copy ended 300 hours ago, so 300 candles are due: ten runs' rows.
    let synced = Timestamp::from_unix_ms(NOW.div_euclid(HOUR) * HOUR - 300 * HOUR);
    store
        .save_candles(&btc, Interval::OneHour, &[], synced)
        .await
        .unwrap();
    // Within the hour, so the latest closed candle stays the same.
    sync_minutes(&market, &steps, HistoryMode::Lean, 40).await;
    let stored = store.stored(&btc, Interval::OneHour);
    assert_eq!(stored[0].time_ms.unix_ms(), synced.unix_ms() - HOUR);
    assert_eq!(
        stored.last().unwrap().time_ms.unix_ms(),
        NOW.div_euclid(HOUR) * HOUR - HOUR
    );
    assert!(contiguous(&stored, HOUR));
}

/// Stores `count` 1 minute candles of BTC-PERP ending `ago` candles before the forming one.
async fn store_old_candles(store: &MemoryMarketStore, ago: i64, count: i64) -> Vec<Candle> {
    let forming = NOW.div_euclid(MINUTE) * MINUTE;
    let candles: Vec<Candle> = (0..count)
        .map(|index| Candle {
            time_ms: Timestamp::from_unix_ms(forming - (ago + count - index) * MINUTE),
            open: 7.0,
            high: 8.0,
            low: 6.0,
            close: 7.5,
            volume: 1.0,
        })
        .collect();
    store
        .save_candles(
            &id("BTC-PERP"),
            Interval::OneMinute,
            &candles,
            Timestamp::from_unix_ms(NOW),
        )
        .await
        .unwrap();
    candles
}

#[tokio::test]
async fn history_older_than_hyperliquid_keeps_comes_from_storage() {
    let fake = Arc::new(Fake::default());
    let (market, _, store) = stored_market(&fake);
    let stored = store_old_candles(&store, LIVE_CANDLES, 10).await;
    let before =
        Timestamp::from_unix_ms(NOW.div_euclid(MINUTE) * MINUTE - (LIVE_CANDLES - 3) * MINUTE);
    let candles = market
        .candles(&id("BTC-PERP"), Interval::OneMinute, Some(before), 13)
        .await
        .unwrap()
        .unwrap();
    // Ten stored candles, then three of Hyperliquid's, oldest first without gaps.
    assert_eq!(candles[..10], stored[..]);
    assert_eq!(candles[10].open, 100.0);
    assert_eq!(candles.len(), 13);
    let request = fake.requests.lock().unwrap().last().unwrap().clone();
    let horizon = NOW.div_euclid(MINUTE) * MINUTE - LIVE_CANDLES * MINUTE;
    assert_eq!(request["req"]["startTime"], horizon);

    // Entirely past the horizon: no candle request at all.
    let requests = fake.count("candleSnapshot");
    let older = market
        .candles(
            &id("BTC-PERP"),
            Interval::OneMinute,
            Some(stored[5].time_ms),
            3,
        )
        .await
        .unwrap()
        .unwrap();
    assert_eq!(older[..], stored[2..5]);
    assert_eq!(fake.count("candleSnapshot"), requests);
}

#[tokio::test]
async fn stored_candles_stand_in_when_hyperliquid_fails() {
    let fake = Arc::new(Fake::default());
    let (market, _, store) = stored_market(&fake);
    let stored = store_old_candles(&store, 1, 5).await;
    fake.reply
        .lock()
        .unwrap()
        .insert("candleSnapshot", json!({ "error": "rate limited" }));
    let candles = market
        .candles(&id("BTC-PERP"), Interval::OneMinute, None, 10)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(candles, stored);
    // Nothing stored for the interval: the failure stands.
    assert!(
        market
            .candles(&id("BTC-PERP"), Interval::OneHour, None, 10)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn delisted_markets_keep_their_stored_history_without_tickers_or_updates() {
    let fake = Arc::new(Fake::default());
    let (market, steps, store) = stored_market(&fake);
    market.sync(HistoryMode::Lean).await;
    let stored = store_old_candles(&store, 1, 5).await;
    let mut perpetuals = perpetuals();
    perpetuals[0]["universe"][0]["isDelisted"] = json!(true);
    fake.reply
        .lock()
        .unwrap()
        .insert("metaAndAssetCtxs", perpetuals);
    // The next catalog read, five minutes on.
    steps.sleep(Duration::from_secs(5 * 60)).await;
    steps.sleep(CATALOG_TTL).await;
    let minute = steps.now().unix_ms().div_euclid(MINUTE);
    steps
        .sleep(Duration::from_secs(
            u64::try_from((5 - minute % 5) % 5 * 60).unwrap(),
        ))
        .await;
    let report = market.sync(HistoryMode::Lean).await;
    assert!(report.instruments >= 1);
    let btc = id("BTC-PERP");
    // Reported for alerts' notices, with when it left.
    assert_eq!(
        report.delisted,
        [Delisting {
            instrument: btc.clone(),
            at: steps.now(),
        }]
    );
    // A day later it is no longer reported.
    steps.sleep(DELISTED_NOTICE_WINDOW).await;
    let minute = steps.now().unix_ms().div_euclid(MINUTE);
    steps
        .sleep(Duration::from_secs(
            u64::try_from((5 - minute % 5) % 5 * 60).unwrap(),
        ))
        .await;
    assert_eq!(market.sync(HistoryMode::Lean).await.delisted, []);

    let listed: Vec<InstrumentId> = market
        .instruments()
        .await
        .unwrap()
        .into_iter()
        .map(|item| item.id)
        .collect();
    assert!(!listed.contains(&btc));
    let delisted = market.delisted().await.unwrap();
    assert_eq!(delisted.len(), 1);
    assert_eq!(delisted[0].id, btc);
    assert_eq!(market.instrument(&btc).await, Ok(None));
    assert_eq!(market.ticker(&btc).await, Ok(None));

    let requests = fake.count("candleSnapshot");
    let candles = market
        .candles(&btc, Interval::OneMinute, None, 3)
        .await
        .unwrap()
        .unwrap();
    // Minutes after it left: its last stored candles, not an empty window.
    let last = store.stored(&btc, Interval::OneMinute);
    assert_eq!(candles[..], last[last.len() - 3..]);
    assert!(stored.iter().all(|candle| last.contains(candle)));
    assert_eq!(fake.count("candleSnapshot"), requests);
    let updates: Vec<_> = market.updates(&btc, Interval::OneMinute).collect().await;
    assert_eq!(updates, [Err(ProviderError)]);
}

#[tokio::test]
async fn short_interval_candles_expire_after_ninety_days_for_every_market() {
    let store = MemoryMarketStore::default();
    let now = Timestamp::from_unix_ms(NOW);
    let candle = |time: Timestamp| Candle {
        time_ms: time,
        open: 1.0,
        high: 1.0,
        low: 1.0,
        close: 1.0,
        volume: 0.0,
    };
    let old = now - history::SHORT_RETENTION - Duration::from_secs(60);
    // A listed and a delisted market alike, whether or not the mode still stores the interval.
    let markets = [id("BTC-PERP"), id("ETH-PERP")];
    for market in &markets {
        for &interval in Interval::ALL {
            store
                .save_candles(market, interval, &[candle(old), candle(now)], now)
                .await
                .unwrap();
        }
    }
    // One a chunk: each interval has two to delete, so it takes three calls.
    for expiry in [Expiry::Pending, Expiry::Pending, Expiry::Done] {
        assert_eq!(history::expire(&store, now, 1).await.unwrap(), expiry);
    }
    for market in &markets {
        for &interval in Interval::ALL {
            let kept = if history::retention(interval).is_some() {
                1
            } else {
                2
            };
            assert_eq!(store.stored(market, interval).len(), kept, "{interval:?}");
        }
    }
}

#[tokio::test]
async fn a_market_has_the_icon_that_is_certainly_its_own() {
    let fake = Arc::new(Fake::default());
    let drawing = r#"<svg><path d="M0 0"/></svg>"#;
    *fake.icons.lock().unwrap() = Some(
        ["BTC", "PEPE", "HYPE_spot", "BTC_spot"]
            .into_iter()
            .map(|name| (name, drawing))
            .collect(),
    );
    let (market, steps) = market(&fake);
    for (market_id, icon) in [
        ("BTC-PERP", "BTC"),
        // The perpetual is on a thousand tokens.
        ("KPEPE-PERP", "PEPE"),
        // Spot pairs by the pair, not the token's name.
        ("HYPE-USDC", "HYPE_spot"),
        ("UBTC-USDC", "BTC_spot"),
    ] {
        fake.icons_read.lock().unwrap().clear();
        assert!(
            market.logo(&id(market_id)).await.unwrap().is_some(),
            "{market_id}"
        );
        assert_eq!(*fake.icons_read.lock().unwrap(), [icon]);
    }
    // Listed, but Hyperliquid has no icon for it. Either answer is read once a day.
    assert_eq!(market.logo(&id("NEWCOIN-PERP")).await.unwrap(), None);
    fake.icons_read.lock().unwrap().clear();
    market.logo(&id("NEWCOIN-PERP")).await.unwrap();
    market.logo(&id("BTC-PERP")).await.unwrap();
    assert!(fake.icons_read.lock().unwrap().is_empty());
    steps.sleep(LOGO_TTL).await;
    market.logo(&id("BTC-PERP")).await.unwrap();
    assert_eq!(*fake.icons_read.lock().unwrap(), ["BTC"]);
    // Not in the catalog, so nothing is read.
    fake.icons_read.lock().unwrap().clear();
    assert_eq!(market.logo(&id("NOPE-PERP")).await.unwrap(), None);
    assert!(fake.icons_read.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_spot_token_never_takes_another_tokens_icon() {
    let fake = Arc::new(Fake::default());
    // Anyone can deploy a token under a known name; this one trades as pair 20.
    let mut reply = spot();
    reply[0]["universe"][1]["name"] = json!("@20");
    reply[1][1]["coin"] = json!("@20");
    fake.reply
        .lock()
        .unwrap()
        .insert("spotMetaAndAssetCtxs", reply);
    *fake.icons.lock().unwrap() = Some(HashMap::from([(
        "HYPE_spot",
        r#"<svg><path d="M0 0"/></svg>"#,
    )]));
    let (market, _) = market(&fake);
    assert!(market.instrument(&id("HYPE-USDC")).await.unwrap().is_some());
    assert_eq!(market.logo(&id("HYPE-USDC")).await.unwrap(), None);
    assert!(fake.icons_read.lock().unwrap().is_empty());
}

#[tokio::test]
async fn an_unsafe_icon_is_none_and_an_unreachable_one_an_outage() {
    let fake = Arc::new(Fake::default());
    let (market, _) = market(&fake);
    assert!(market.logo(&id("BTC-PERP")).await.is_err());
    // An outage is not kept.
    for svg in [
        "<!doctype html><html></html>",
        r#"<svg><image href="https://evil.test/x.png"/></svg>"#,
    ] {
        let (market, _) = self::market(&fake);
        *fake.icons.lock().unwrap() = Some(HashMap::from([("BTC", svg)]));
        assert_eq!(market.logo(&id("BTC-PERP")).await.unwrap(), None);
    }
}

#[tokio::test]
async fn perpetual_tickers_carry_funding_oi_mark_oracle_and_leverage_while_spot_leaves_them_out() {
    let fake = Arc::new(Fake::default());
    let (market, _) = market(&fake);
    let btc = market.ticker(&id("BTC-PERP")).await.unwrap().unwrap();
    let perp = btc.perpetual.expect("perpetual metrics on BTC-PERP");
    assert_eq!(perp.mark, 59_816.0);
    assert_eq!(perp.oracle, 59_816.0);
    assert!((perp.funding_rate - 0.000_012_5).abs() < 1e-12);
    assert!((perp.open_interest - 35_744.9 * 59_816.0).abs() < 1e-3);
    assert_eq!(perp.max_leverage, Some(40));
    assert_eq!(
        perp.next_funding_ms,
        Timestamp::from_unix_ms(Interval::OneHour.open_of(NOW) + Interval::OneHour.millis())
    );

    let spot_ticker = market.ticker(&id("HYPE-USDC")).await.unwrap().unwrap();
    assert_eq!(spot_ticker.perpetual, None);

    // Live activeAssetCtx updates funding, OI, mark and oracle while preserving max_leverage.
    fake.messages.lock().unwrap().push(Ok(json!({
        "channel": "activeAssetCtx",
        "data": {
            "coin": "BTC",
            "ctx": {
                "funding": "-0.00025",
                "openInterest": "40000.0",
                "prevDayPx": "60488.0",
                "dayNtlVlm": "3400000000.0",
                "oraclePx": "60100.0",
                "markPx": "60120.0",
                "midPx": "60110.0",
                "dayBaseVlm": "55000.0"
            }
        }
    })
    .to_string()));
    let mut updates = market.updates(&id("BTC-PERP"), Interval::OneMinute);
    let first = updates.next().await.unwrap().unwrap();
    assert_eq!(first.ticker.perpetual.unwrap().max_leverage, Some(40));
    let second = updates.next().await.unwrap().unwrap();
    let updated = second.ticker.perpetual.unwrap();
    assert_eq!(updated.mark, 60_120.0);
    assert_eq!(updated.oracle, 60_100.0);
    assert!((updated.funding_rate - -0.000_25).abs() < 1e-12);
    assert!((updated.open_interest - 40_000.0 * 60_120.0).abs() < 1e-3);
    assert_eq!(updated.max_leverage, Some(40));
}

#[test]
fn a_perpetual_with_unusable_funding_or_open_interest_stays_listed_without_them() {
    for (field, value) in [
        ("openInterest", json!("-5")),
        ("oraclePx", json!("0")),
        ("funding", Value::Null),
    ] {
        let mut bad = perpetuals();
        bad[1][0][field] = value;
        let snapshot = snapshot_from(bad, spot());
        let statistics = snapshot
            .statistics("BTC")
            .expect("BTC keeps its statistics");
        assert!(statistics.perpetual.is_none(), "{field}");
        // Still listed: dropping it from the snapshot would delist it.
        let listed = reconcile(&[], &snapshot, Timestamp::from_unix_ms(NOW));
        assert!(
            listed
                .iter()
                .any(|record| record.instrument.id == id("BTC-PERP") && record.listed),
            "{field}"
        );
    }
}
