//! Linking wallets (ADR 0018). Every key here comes from a name and holds nothing.

mod support;

use std::{sync::atomic::Ordering, time::Duration};

use dexera_api::{
    clock::{Clock, DAY},
    limits::Exact,
    wallets::{
        self, CHALLENGE_TTL, MAX_WALLETS,
        ownership::{ChainId, OwnershipMessage, SiteOrigin, testing::TestWallet},
    },
};
use serde_json::{Value, json};
use support::{SITE, TestApp};

const ARBITRUM: u64 = 42_161;

async fn challenge(app: &TestApp, token: &str, wallet: &TestWallet) -> Value {
    let body = json!({ "address": wallet.address().checksummed(), "chain_id": ARBITRUM });
    let (status, body) = app
        .authorized_json("POST", "/v1/wallets/challenges", token, Some(body))
        .await;
    assert_eq!(status, 201, "{body}");
    body
}

async fn link(app: &TestApp, token: &str, challenge: &Value, signature: &str) -> (u16, Value) {
    let body = json!({ "challenge": challenge["id"], "signature": signature, "name": "Main" });
    app.authorized_json("POST", "/v1/wallets", token, Some(body))
        .await
}

fn text(challenge: &Value) -> &str {
    challenge["message"].as_str().unwrap()
}

/// Links `wallet` the way the page does.
async fn connect(app: &TestApp, token: &str, wallet: &TestWallet) -> (u16, Value) {
    let challenge = challenge(app, token, wallet).await;
    link(app, token, &challenge, &wallet.sign(text(&challenge))).await
}

async fn listed(app: &TestApp, token: &str) -> Vec<Value> {
    let (status, body) = app.authorized_json("GET", "/v1/wallets", token, None).await;
    assert_eq!(status, 200);
    body["wallets"].as_array().unwrap().clone()
}

fn code(body: &Value) -> &str {
    body["error"]["code"].as_str().unwrap()
}

fn chain(id: u64) -> ChainId {
    ChainId::try_from(id).unwrap()
}

#[tokio::test]
async fn a_signed_message_links_the_wallet() {
    let app = TestApp::new();
    let token = app.sign_up("ada@example.com").await;
    let wallet = TestWallet::named("ada");
    let challenge = challenge(&app, &token, &wallet).await;
    let address = wallet.address().checksummed();
    let message = text(&challenge);
    let lines: Vec<&str> = message.lines().collect();
    assert_eq!(
        lines[0],
        "dexera.example wants you to sign in with your Ethereum account:"
    );
    assert_eq!(lines[1], address);
    assert_eq!(
        lines[3],
        "Link this wallet to the Dexera account ada, to view its portfolio. This moves no funds \
         and grants no permission to trade, transfer or spend. It does not sign you in."
    );
    assert_eq!(lines[5], format!("URI: {SITE}/dashboard/portfolio"));
    assert_eq!(lines[6..8], ["Version: 1", "Chain ID: 42161"]);
    assert!(lines[8].len() == "Nonce: ".len() + 32);
    assert_eq!(lines[9], "Issued At: 2027-01-15T08:00:00.000Z");
    assert_eq!(lines[10], "Expiration Time: 2027-01-15T08:05:00.000Z");
    assert_eq!(
        lines[11..],
        ["Resources:", "- urn:dexera:link-wallet:read-only"]
    );

    let (status, linked) = link(&app, &token, &challenge, &wallet.sign(message)).await;
    assert_eq!(status, 201, "{linked}");
    assert_eq!(linked["address"], address);
    assert_eq!(linked["name"], "Main");
    assert_eq!(listed(&app, &token).await, vec![linked]);
}

#[tokio::test]
async fn a_message_is_used_once_even_by_parallel_requests() {
    let app = TestApp::new();
    let token = app.sign_up("ada@example.com").await;
    let wallet = TestWallet::named("ada");
    let challenge = challenge(&app, &token, &wallet).await;
    let signature = wallet.sign(text(&challenge));
    let attempts = (0..8).map(|_| link(&app, &token, &challenge, &signature));
    let answers = futures_util::future::join_all(attempts).await;
    assert_eq!(
        answers.iter().filter(|(status, _)| *status == 201).count(),
        1
    );
    for (status, body) in answers.iter().filter(|(status, _)| *status != 201) {
        assert_eq!((*status, code(body)), (410, "wallet_challenge_expired"));
    }
}

#[tokio::test]
async fn a_wrong_signature_also_spends_the_message() {
    let app = TestApp::new();
    let token = app.sign_up("ada@example.com").await;
    let (ada, bob) = (TestWallet::named("ada"), TestWallet::named("bob"));
    let refused = |signature: String, expected: (u16, &'static str)| {
        let (app, token, ada) = (&app, &token, &ada);
        async move {
            let challenge = challenge(app, token, ada).await;
            // What each wallet would answer for this very message.
            let signature = match signature.as_str() {
                "other account" => TestWallet::named("bob").sign(text(&challenge)),
                "malleated" => ada.sign_malleated(text(&challenge)),
                "contract" => format!("0x{}", "ab".repeat(160)),
                "other text" => ada.sign("Dexera wants nothing"),
                _ => signature,
            };
            let (status, body) = link(app, token, &challenge, &signature).await;
            assert_eq!((status, code(&body)), expected);
            let right = ada.sign(text(&challenge));
            let (status, body) = link(app, token, &challenge, &right).await;
            assert_eq!((status, code(&body)), (410, "wallet_challenge_expired"));
        }
    };
    refused("other account".into(), (403, "wallet_mismatch")).await;
    refused("other text".into(), (403, "wallet_mismatch")).await;
    refused("malleated".into(), (400, "invalid_signature")).await;
    refused("0x12".into(), (422, "contract_wallet")).await;
    refused("contract".into(), (422, "contract_wallet")).await;
    refused("not hexadecimal".into(), (400, "invalid_signature")).await;
    assert!(listed(&app, &token).await.is_empty());
    // Signing for one address never links another.
    let own = challenge(&app, &token, &bob).await;
    let (_, body) = link(&app, &token, &own, &ada.sign(text(&own))).await;
    assert_eq!(code(&body), "wallet_mismatch");
}

#[tokio::test]
async fn a_message_expires_and_a_newer_one_replaces_it() {
    let app = TestApp::new();
    let token = app.sign_up("ada@example.com").await;
    let wallet = TestWallet::named("ada");
    let first = challenge(&app, &token, &wallet).await;
    let second = challenge(&app, &token, &wallet).await;
    assert_ne!(text(&first), text(&second));
    let (status, _) = link(&app, &token, &first, &wallet.sign(text(&first))).await;
    assert_eq!(status, 410);
    app.clock.advance(CHALLENGE_TTL);
    let (status, _) = link(&app, &token, &second, &wallet.sign(text(&second))).await;
    assert_eq!(status, 410);
    let third = challenge(&app, &token, &wallet).await;
    app.clock.advance(CHALLENGE_TTL - Duration::from_millis(1));
    let (status, _) = link(&app, &token, &third, &wallet.sign(text(&third))).await;
    assert_eq!(status, 201);
}

#[tokio::test]
async fn a_signature_made_for_another_site_chain_account_or_moment_proves_nothing() {
    let app = TestApp::new();
    let token = app.sign_up("ada@example.com").await;
    let wallet = TestWallet::named("ada");
    let address = wallet.address();
    let site = SiteOrigin::parse(SITE, false).unwrap();
    let elsewhere = SiteOrigin::parse("https://dexera.example.evil.test", false).unwrap();
    type Change = (&'static str, &'static dyn Fn(&mut OwnershipMessage<'_>));
    let changes: [Change; 4] = [
        ("chain", &|message| message.chain_id = chain(1)),
        ("account", &|message| message.account = "bob"),
        ("nonce", &|message| {
            message.nonce = "00000000000000000000000000000000"
        }),
        ("expiry", &|message| {
            message.expires_at = message.expires_at + DAY
        }),
    ];
    for index in 0..=changes.len() {
        let challenge = challenge(&app, &token, &wallet).await;
        let nonce = text(&challenge)
            .lines()
            .find_map(|line| line.strip_prefix("Nonce: "))
            .unwrap();
        let now = app.clock.now();
        let mut message = OwnershipMessage {
            site: &site,
            address: &address,
            account: "ada",
            chain_id: chain(ARBITRUM),
            nonce,
            issued_at: now,
            expires_at: now + CHALLENGE_TTL,
        };
        assert_eq!(
            message.text(),
            text(&challenge),
            "the test writes the same text"
        );
        match changes.get(index) {
            Some((_, change)) => change(&mut message),
            None => message.site = &elsewhere,
        }
        let (status, body) = link(&app, &token, &challenge, &wallet.sign(&message.text())).await;
        assert_eq!((status, code(&body)), (403, "wallet_mismatch"), "{index}");
    }
}

#[tokio::test]
async fn wallets_belong_to_one_account_and_linking_signs_nobody_in() {
    let app = TestApp::new();
    let ada = app.sign_up("ada@example.com").await;
    let bob = app.sign_up("bob@example.com").await;
    let wallet = TestWallet::named("shared");
    let pending = challenge(&app, &ada, &wallet).await;
    let signature = wallet.sign(text(&pending));
    // Another account cannot use the message, and trying does not spend it.
    let (status, _) = link(&app, &bob, &pending, &signature).await;
    assert_eq!(status, 410);
    let (status, own) = link(&app, &ada, &pending, &signature).await;
    assert_eq!(status, 201);
    assert!(own.get("token").is_none());
    assert!(listed(&app, &bob).await.is_empty());

    // Not even by id, and the answer is the same as for an id that names nothing.
    let path = format!("/v1/wallets/{}", own["id"].as_str().unwrap());
    let rename = Some(json!({ "name": "Mine" }));
    for (method, body) in [("PATCH", rename.clone()), ("DELETE", None)] {
        for path in [path.as_str(), "/v1/wallets/nothing"] {
            let (status, answer) = app.authorized_json(method, path, &bob, body.clone()).await;
            assert_eq!((status, code(&answer)), (404, "unknown_wallet"));
        }
    }
    // Two accounts may hold one address; neither learns of the other.
    let (status, theirs) = connect(&app, &bob, &wallet).await;
    assert_eq!(status, 201);
    assert_ne!(theirs["id"], own["id"]);
    let (status, _) = app.authorized_json("DELETE", &path, &ada, None).await;
    assert_eq!(status, 204);
    assert!(listed(&app, &ada).await.is_empty());
    assert_eq!(listed(&app, &bob).await.len(), 1);
}

#[tokio::test]
async fn proving_again_confirms_without_a_second_wallet() {
    let app = TestApp::new();
    let token = app.sign_up("ada@example.com").await;
    let wallet = TestWallet::named("ada");
    let (_, first) = connect(&app, &token, &wallet).await;
    let path = format!("/v1/wallets/{}", first["id"].as_str().unwrap());
    let (status, _) = app
        .authorized_json("PATCH", &path, &token, Some(json!({ "name": " Savings " })))
        .await;
    assert_eq!(status, 204);
    app.clock.advance(Duration::from_secs(60));
    let (status, again) = connect(&app, &token, &wallet).await;
    assert_eq!(status, 201);
    assert_eq!(again["id"], first["id"]);
    assert_eq!(again["name"], "Savings");
    assert!(again["verified_at_ms"].as_i64() > first["verified_at_ms"].as_i64());
    assert_eq!(listed(&app, &token).await.len(), 1);
}

#[tokio::test]
async fn an_account_links_a_bounded_number_of_wallets() {
    let app = TestApp::new();
    let token = app.sign_up("ada@example.com").await;
    for index in 0..MAX_WALLETS {
        let (status, _) = connect(&app, &token, &TestWallet::named(&index.to_string())).await;
        assert_eq!(status, 201);
    }
    let (status, body) = connect(&app, &token, &TestWallet::named("one more")).await;
    assert_eq!((status, code(&body)), (409, "wallet_limit_reached"));
    // One already linked is still confirmed.
    let (status, _) = connect(&app, &token, &TestWallet::named("0")).await;
    assert_eq!(status, 201);
}

#[tokio::test]
async fn messages_are_limited_exactly_and_forgotten_after_a_day() {
    let app = TestApp::new();
    let token = app.sign_up("ada@example.com").await;
    let wallet = TestWallet::named("ada");
    for _ in 0..Exact::ProveWallet.quota().max {
        challenge(&app, &token, &wallet).await;
    }
    let body = json!({ "address": wallet.address().checksummed(), "chain_id": 1 });
    let (status, answer) = app
        .authorized_json("POST", "/v1/wallets/challenges", &token, Some(body.clone()))
        .await;
    assert_eq!((status, code(&answer)), (429, "rate_limited"));
    let wait = answer["error"]["retry_after_seconds"].as_u64().unwrap();
    app.clock.advance(Duration::from_secs(wait));
    challenge(&app, &token, &wallet).await;
    app.clock.advance(DAY * 2);
    wallets::delete_stale(&*app.wallets, app.clock.now())
        .await
        .unwrap();
    challenge(&app, &token, &wallet).await;
}

#[tokio::test]
async fn malformed_requests_are_refused() {
    let app = TestApp::new();
    let token = app.sign_up("ada@example.com").await;
    let address = TestWallet::named("ada").address().checksummed();
    for (body, expected) in [
        (
            json!({ "address": "0x12", "chain_id": 1 }),
            "invalid_request",
        ),
        (
            json!({ "address": address, "chain_id": 0 }),
            "invalid_request",
        ),
        (
            json!({ "address": address, "chain_id": 1_u64 << 60 }),
            "invalid_request",
        ),
        (json!({ "address": address }), "invalid_request"),
        (
            json!({ "address": address, "chain_id": 1, "domain": "evil.test" }),
            "invalid_request",
        ),
        (
            json!({ "address": address, "chain_id": 1, "private_key": "0x" }),
            "invalid_request",
        ),
    ] {
        let (status, answer) = app
            .authorized_json("POST", "/v1/wallets/challenges", &token, Some(body))
            .await;
        assert_eq!((status, code(&answer)), (400, expected));
    }
    let wallet = TestWallet::named("ada");
    let pending = challenge(&app, &token, &wallet).await;
    let signature = wallet.sign(text(&pending));
    for name in ["", "  ", "\n\u{0}", &"é".repeat(41)] {
        let body = json!({ "challenge": pending["id"], "signature": signature, "name": name });
        let (status, answer) = app
            .authorized_json("POST", "/v1/wallets", &token, Some(body))
            .await;
        assert_eq!((status, code(&answer)), (400, "invalid_request"));
    }
    // A refused name spends nothing.
    assert_eq!(link(&app, &token, &pending, &signature).await.0, 201);
}

#[tokio::test]
async fn every_route_needs_a_session_and_reports_outages() {
    let app = TestApp::new();
    let token = app.sign_up("ada@example.com").await;
    let id = "00000000-0000-4000-8000-000000000000";
    let address = TestWallet::named("ada").address().checksummed();
    let wallet = format!("/v1/wallets/{id}");
    let routes = [
        ("GET", "/v1/wallets", None),
        ("GET", "/v1/wallets/positions", None),
        (
            "POST",
            "/v1/wallets/challenges",
            Some(json!({ "address": address, "chain_id": 1 })),
        ),
        (
            "POST",
            "/v1/wallets",
            Some(json!({ "challenge": id, "signature": "0x", "name": "a" })),
        ),
        ("PATCH", wallet.as_str(), Some(json!({ "name": "a" }))),
        ("DELETE", wallet.as_str(), None),
    ];
    app.wallets.set_unavailable(true);
    for (method, path, body) in routes {
        let made_up = "a".repeat(43);
        let (status, _) = app
            .authorized_json(method, path, &made_up, body.clone())
            .await;
        assert_eq!(status, 401, "{method} {path}");
        let (status, answer) = app.authorized_json(method, path, &token, body).await;
        assert_eq!(
            (status, code(&answer)),
            (503, "unavailable"),
            "{method} {path}"
        );
    }
}

async fn sync(app: &TestApp, token: &str, wallet: &Value) -> (u16, Value) {
    let path = format!("/v1/wallets/{}/sync", wallet["id"].as_str().unwrap());
    app.authorized_json("POST", &path, token, None).await
}

#[tokio::test]
async fn a_wallet_is_read_step_by_step_for_its_owner_alone() {
    let app = TestApp::new();
    let ada = app.sign_up("ada@example.com").await;
    let bob = app.sign_up("bob@example.com").await;
    let (_, wallet) = connect(&app, &ada, &TestWallet::named("ada")).await;
    let (status, body) = sync(&app, &bob, &wallet).await;
    assert_eq!((status, code(&body)), (404, "unknown_wallet"));
    assert_eq!(app.venue.reads.load(Ordering::Relaxed), 0);
    assert_eq!(listed(&app, &ada).await[0].get("sync"), None);
    let (status, body) = sync(&app, &ada, &wallet).await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["complete"], true);
    assert_eq!(body["progress_pct"], 100);
    assert!(body["from_ms"].as_i64() < body["as_of_ms"].as_i64());
    assert!(!body.to_string().contains("0x"), "no address");
    assert_eq!(listed(&app, &ada).await[0]["sync"], body);
    let (_, confirmed) = connect(&app, &ada, &TestWallet::named("ada")).await;
    assert_eq!(confirmed["sync"], body, "proving again keeps it");
    // Seconds later there is nothing to read.
    let reads = app.venue.reads.load(Ordering::Relaxed);
    app.clock.advance(Duration::from_secs(5));
    assert_eq!(sync(&app, &ada, &wallet).await.1, body);
    assert_eq!(app.venue.reads.load(Ordering::Relaxed), reads);
    assert_eq!(app.wallets.kept_ledgers(), 1);
    let path = format!("/v1/wallets/{}", wallet["id"].as_str().unwrap());
    app.authorized_json("DELETE", &path, &ada, None).await;
    assert_eq!(
        app.wallets.kept_ledgers(),
        0,
        "what was read goes with the wallet"
    );
    assert_eq!(sync(&app, &ada, &wallet).await.0, 404);
}

#[tokio::test]
async fn an_address_the_venue_does_not_know_is_said_to_be_empty() {
    let app = TestApp::new();
    let token = app.sign_up("ada@example.com").await;
    let (_, wallet) = connect(&app, &token, &TestWallet::named("ada")).await;
    app.venue.empty.store(true, Ordering::Relaxed);
    let (status, body) = sync(&app, &token, &wallet).await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(
        (&body["complete"], &body["empty"]),
        (&json!(true), &json!(true))
    );
    app.venue.empty.store(false, Ordering::Relaxed);
    let (_, other) = connect(&app, &token, &TestWallet::named("bob")).await;
    assert_eq!(sync(&app, &token, &other).await.1["empty"], false);
}

#[tokio::test]
async fn an_outage_is_said_and_keeps_what_was_read() {
    let app = TestApp::new();
    let token = app.sign_up("ada@example.com").await;
    let (_, wallet) = connect(&app, &token, &TestWallet::named("ada")).await;
    app.venue.down.store(true, Ordering::Relaxed);
    let (status, body) = sync(&app, &token, &wallet).await;
    assert_eq!((status, code(&body)), (503, "venue_unavailable"));
    assert_eq!(app.wallets.kept_ledgers(), 0);
    app.venue.down.store(false, Ordering::Relaxed);
    assert_eq!(sync(&app, &token, &wallet).await.0, 200);
    app.clock.advance(Duration::from_secs(60));
    app.venue.down.store(true, Ordering::Relaxed);
    assert_eq!(sync(&app, &token, &wallet).await.0, 503);
    assert_eq!(app.wallets.kept_ledgers(), 1);
}

#[tokio::test]
async fn steps_a_day_are_bounded_exactly() {
    let app = TestApp::new();
    let token = app.sign_up("ada@example.com").await;
    let (_, wallet) = connect(&app, &token, &TestWallet::named("ada")).await;
    let path = format!("/v1/wallets/{}", wallet["id"].as_str().unwrap());
    let quota = Exact::SyncWallet.quota();
    // A disconnect does not give the steps back.
    for step in 0..quota.max {
        app.clock.advance(Duration::from_secs(20));
        assert_eq!(sync(&app, &token, &wallet).await.0, 200, "{step}");
    }
    app.clock.advance(Duration::from_secs(20));
    let (status, body) = sync(&app, &token, &wallet).await;
    assert_eq!((status, code(&body)), (429, "rate_limited"));
    app.authorized_json("DELETE", &path, &token, None).await;
    let (_, again) = connect(&app, &token, &TestWallet::named("ada")).await;
    assert_eq!(sync(&app, &token, &again).await.0, 429);
    let wait = body["error"]["retry_after_seconds"].as_u64().unwrap();
    app.clock.advance(Duration::from_secs(wait));
    let token = app.sign_in_with_code("ada@example.com").await;
    assert_eq!(sync(&app, &token, &again).await.0, 200);
}

#[tokio::test]
async fn wallet_positions_return_enriched_holdings_orders_and_margin_for_owner_alone() {
    let app = TestApp::new();
    // Authentication is required.
    let (unauth, _) = app
        .authorized_json("GET", "/v1/wallets/positions", &"a".repeat(43), None)
        .await;
    assert_eq!(unauth, 401);

    let ada = app.sign_up("ada@example.com").await;
    let bob = app.sign_up("bob@example.com").await;

    // Empty before any wallet is linked.
    let (status, empty) = app
        .authorized_json("GET", "/v1/wallets/positions", &ada, None)
        .await;
    assert_eq!(status, 200, "{empty}");
    assert_eq!(empty["wallets"].as_array().unwrap().len(), 0);
    assert_eq!(empty["positions"].as_array().unwrap().len(), 0);
    assert_eq!(empty["orders"].as_array().unwrap().len(), 0);
    assert!(empty["source"].is_null());
    assert!(empty["as_of_ms"].is_null());

    // Link and sync one wallet for Ada.
    let (_, wallet) = connect(&app, &ada, &TestWallet::named("ada")).await;
    let wallet_id = wallet["id"].as_str().unwrap();
    for _ in 0..8 {
        let (sync_status, body) = sync(&app, &ada, &wallet).await;
        assert_eq!(sync_status, 200, "{body}");
        if body["complete"] == true {
            break;
        }
        app.clock.advance(Duration::from_secs(20));
    }

    let (status, holdings) = app
        .authorized_json("GET", "/v1/wallets/positions", &ada, None)
        .await;
    assert_eq!(status, 200, "{holdings}");
    assert_eq!(holdings["source"], "hyperliquid");
    assert!(holdings["as_of_ms"].as_i64().is_some());

    let wallets = holdings["wallets"].as_array().unwrap();
    assert_eq!(wallets.len(), 1);
    assert_eq!(wallets[0]["wallet_id"], wallet_id);
    assert_eq!(wallets[0]["wallet_name"], "Main");
    assert!(wallets[0]["account_value"].as_str().is_some());
    assert!(wallets[0]["margin_used"].as_str().is_some());
    assert!(wallets[0]["withdrawable"].as_str().is_some());

    let positions = holdings["positions"].as_array().unwrap();
    assert!(
        !positions.is_empty(),
        "mock wallet should carry open positions"
    );
    for pos in positions {
        assert_eq!(pos["wallet_id"], wallet_id);
        assert!(pos["entry_price"].as_str().is_some());
        assert!(pos["liquidation_price"].as_str().is_some());
        assert!(pos["leverage"].as_i64().is_some_and(|lev| lev > 0));
        assert!(pos["margin_used"].as_str().is_some());
    }

    let orders = holdings["orders"].as_array().unwrap();
    assert!(
        !orders.is_empty(),
        "mock wallet should carry resting open orders"
    );
    for ord in orders {
        assert_eq!(ord["wallet_id"], wallet_id);
        assert!(matches!(
            ord["kind"].as_str(),
            Some("limit" | "stop" | "take_profit")
        ));
        assert!(matches!(ord["side"].as_str(), Some("buy" | "sell")));
        assert!(ord["price"].as_str().is_some());
        assert!(ord["quantity"].as_str().is_some());
    }

    // Bob sees nothing of Ada's wallet holdings.
    let (bob_status, bob_holdings) = app
        .authorized_json("GET", "/v1/wallets/positions", &bob, None)
        .await;
    assert_eq!(bob_status, 200, "{bob_holdings}");
    assert_eq!(bob_holdings["wallets"].as_array().unwrap().len(), 0);
    assert_eq!(bob_holdings["positions"].as_array().unwrap().len(), 0);
    assert_eq!(bob_holdings["orders"].as_array().unwrap().len(), 0);

    // Unlinking removes the stored holdings immediately.
    let path = format!("/v1/wallets/{wallet_id}");
    assert_eq!(
        app.authorized_json("DELETE", &path, &ada, None).await.0,
        204
    );
    let (_, after_delete) = app
        .authorized_json("GET", "/v1/wallets/positions", &ada, None)
        .await;
    assert_eq!(after_delete["wallets"].as_array().unwrap().len(), 0);
    assert_eq!(after_delete["positions"].as_array().unwrap().len(), 0);
    assert_eq!(after_delete["orders"].as_array().unwrap().len(), 0);
}
