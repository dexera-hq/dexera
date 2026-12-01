use std::collections::HashSet;

use super::*;
use crate::chat::RoomName;

/// Every simulated person and room exists.
pub(super) fn world() -> World {
    World {
        people: PEOPLE
            .iter()
            .map(|person| Some(person_id(person)))
            .collect(),
        rooms: ROOMS.iter().map(|room| Some(room_id(room))).collect(),
        pictures: Vec::new(),
    }
}

/// Live quotes of every asset at `price`, up 2.5% on the day.
fn quotes(price: f64) -> Quotes {
    Quotes {
        now: i64::MAX,
        live: ASSETS
            .iter()
            .map(|asset| (*asset, market::Quote { price, change: 2.5 }))
            .collect(),
        lines: Mutex::new(BTreeMap::new()),
    }
}

/// No quote at all, as when the market cannot be read.
pub(super) fn unquoted() -> Quotes {
    Quotes {
        now: i64::MAX,
        live: BTreeMap::new(),
        lines: Mutex::new(BTreeMap::new()),
    }
}

pub(super) fn play<'a>(world: &'a World, index: usize, quotes: &'a Quotes) -> Play<'a> {
    Play {
        world,
        index,
        real: &[],
        quotes,
    }
}

/// 2026-10-10T00:00:00Z.
const DAY_START: i64 = 1_791_590_400_000;
const HOUR: i64 = 3_600_000;

/// Placeholders in a line: `{asset}` and the like, or role names.
fn placeholders(text: &str) -> Vec<&str> {
    text.split('{')
        .skip(1)
        .filter_map(|part| part.split_once('}').map(|(key, _)| key))
        .collect()
}

const MARKET_KEYS: [&str; 6] = ["asset", "price", "change", "dir", "level", "floor"];

#[test]
fn people_have_valid_unique_usernames_pictures_and_rooms() {
    let mut names = HashSet::new();
    for person in PEOPLE {
        let username = Username::parse(person.username)
            .unwrap_or_else(|| panic!("{} is not a username", person.username));
        assert!(!username.is_reserved(), "{}", person.username);
        assert!(names.insert(username.key()), "{} twice", person.username);
        assert!(
            (-10..=12).contains(&person.utc_offset),
            "{}",
            person.username
        );
        assert!(
            (0.4..=1.8).contains(&person.chattiness),
            "{}",
            person.username
        );
        assert!(!person.hangouts.is_empty(), "{}", person.username);
        if let Some(url) = picture_url(person) {
            assert!(url.starts_with("https://"), "{url}");
        }
    }
    // Photos, drawn avatars, robots or cats, and initials all appear.
    let kinds: HashSet<std::mem::Discriminant<Picture>> = PEOPLE
        .iter()
        .map(|person| std::mem::discriminant(&person.picture))
        .collect();
    assert_eq!(kinds.len(), 4);
}

#[test]
fn rooms_have_valid_names_owners_and_regulars_at_every_hour() {
    let world = world();
    for (index, room) in ROOMS.iter().enumerate() {
        assert!(RoomName::parse(room.name).is_some(), "{}", room.name);
        let owner = PEOPLE
            .iter()
            .find(|person| person.username == room.owner)
            .unwrap_or_else(|| panic!("{} has no owner", room.name));
        assert!(owner.hangouts.contains(&room.hangout), "{}", room.name);
        assert!(!room.topics.is_empty());
        let regulars = play(&world, index, &unquoted()).regulars();
        assert!(regulars.len() >= 8, "{} has {}", room.name, regulars.len());
        // Someone is around at every hour of the day, so the room never sleeps.
        for hour in 0..24 {
            let at = DAY_START + hour * HOUR;
            assert!(
                regulars.iter().any(|person| awake(&PEOPLE[*person], at)),
                "{} is empty at {hour}:00",
                room.name
            );
        }
    }
}

#[test]
fn scripts_cast_their_roles_in_order_and_reply_to_earlier_lines() {
    for script in SCRIPTS {
        let first = script.lines[0].text;
        assert!((2..=10).contains(&script.lines.len()), "{first}");
        let mut seen = 0;
        for (index, line) in script.lines.iter().enumerate() {
            assert!(line.role <= 3, "{first}");
            assert!(
                usize::from(line.role) <= seen,
                "{first}: roles out of order"
            );
            seen = seen.max(usize::from(line.role) + 1);
            if let Some(to) = line.reply_to {
                assert!(usize::from(to) < index, "{first}: replies forward");
            }
            for key in placeholders(line.text) {
                let role = key.trim_start_matches('@').parse::<usize>();
                assert!(
                    MARKET_KEYS.contains(&key) || role.is_ok_and(|role| role < roles(script.lines)),
                    "{first}: unknown placeholder {{{key}}}"
                );
            }
        }
    }
    for single in SINGLES {
        for key in placeholders(single.text) {
            assert!(MARKET_KEYS.contains(&key), "{}: {{{key}}}", single.text);
        }
    }
    for (pool, extra) in [
        (GREETING_REPLIES, "name"),
        (MENTION_REPLIES, "name"),
        (QUESTION_REPLIES, ""),
        (ACKS, ""),
        (ASSET_REPLIES, ""),
    ] {
        assert!(pool.len() >= 15);
        for text in pool {
            for key in placeholders(text) {
                assert!(
                    MARKET_KEYS.contains(&key) || key == extra,
                    "{text}: {{{key}}}"
                );
            }
        }
    }
    // Every topic a room talks about has conversations and lines of its own.
    for room in ROOMS {
        for (topic, _) in room.topics {
            assert!(
                SCRIPTS.iter().any(|script| script.topic == *topic),
                "{topic:?}"
            );
            assert!(
                SINGLES.iter().any(|single| single.topic == *topic),
                "{topic:?}"
            );
        }
    }
}

#[test]
fn lines_are_written_in_each_voice_with_live_prices() {
    let at = DAY_START + 9 * HOUR;
    let quotes = quotes(91_234.5);
    let quote = quotes.at("BTC", at).unwrap();
    let names = ["mira_k", "fernwood"];
    let text = render(
        "{@1} {asset} at {price}, {change} {dir}. {level} next, {floor} under. {0} out",
        Voice::Plain,
        "BTC",
        at,
        &names,
        &quotes,
    )
    .unwrap();
    assert!(
        text.contains("at 91,235, +2.5% up. 92,000 next, 91,000 under."),
        "{text}"
    );
    assert!(text.starts_with("@fernwood BTC at "), "{text}");
    assert!(text.contains(&price(quote.price)), "{text}");
    assert!(text.ends_with("under. mira_k out"), "{text}");
    assert!(!text.contains('{'), "{text}");

    assert_eq!(
        render(
            "I'm Bullish on {asset}.",
            Voice::Lowercase,
            "SOL",
            at,
            &[],
            &quotes
        )
        .unwrap(),
        "i'm bullish on SOL"
    );
    assert_eq!(
        render("I'm Bullish.", Voice::Casual, "SOL", at, &[], &quotes).unwrap(),
        "im bullish"
    );
    assert_eq!(
        render("looks fine", Voice::Proper, "SOL", at, &[], &quotes).unwrap(),
        "Looks fine."
    );
    assert_eq!(
        render("gm?", Voice::Proper, "SOL", at, &[], &quotes).unwrap(),
        "Gm?"
    );

    assert_eq!(price(64_210.4), "64,210");
    assert_eq!(price(1_234_567.0), "1,234,567");
    assert_eq!(price(182.44), "182.4");
    assert_eq!(price(2.314), "2.31");
    assert_eq!(price(0.18321), "0.1832");
    assert_eq!(step(64_210.0), 1_000.0);
    assert!((step(0.1832) - 0.01).abs() < 1e-12);
    let level = fill("level", "BTC", Some(quote), &[]).unwrap();
    let floor = fill("floor", "BTC", Some(quote), &[]).unwrap();
    let number = |text: &str| text.replace(',', "").parse::<f64>().unwrap();
    assert!(number(&floor) <= quote.price && quote.price < number(&level));
}

#[test]
fn typos_swap_two_neighbouring_letters_of_one_word() {
    for draw in [0.0, 0.3, 0.7, 0.99] {
        let text = "honestly the funding looks cooked";
        let typo = typo(text, draw).unwrap();
        assert_ne!(typo, text);
        assert_eq!(typo.len(), text.len());
        let differ: Vec<usize> = (0..text.len())
            .filter(|at| typo.as_bytes()[*at] != text.as_bytes()[*at])
            .collect();
        assert_eq!(differ.len(), 2, "{typo}");
        assert_eq!(differ[1], differ[0] + 1, "{typo}");
    }
    assert_eq!(typo("ok lol", 0.5), None);
}

#[test]
fn rooms_play_the_same_lines_however_the_time_is_cut() {
    let world = world();
    let quotes = quotes(64_210.0);
    let lobby = play(&world, 0, &quotes);
    let start = DAY_START + 13 * HOUR;
    let whole = lobby.between(start, start + HOUR);
    let mut pieces = Vec::new();
    let mut from = start;
    for step in [1_000, 61_000, 7 * 60_000, 300_000, 2_000, HOUR] {
        let to = (from + step).min(start + HOUR);
        pieces.extend(lobby.between(from, to));
        from = to;
    }
    let key = |said: &Said| (said.at, said.person, format!("{:?}", said.event));
    assert_eq!(
        whole.iter().map(key).collect::<Vec<_>>(),
        pieces.iter().map(key).collect::<Vec<_>>()
    );

    let posts: Vec<&Said> = whole
        .iter()
        .filter(|said| matches!(said.event, Event::Post { .. }))
        .collect();
    // A busy room talks every minute or so, from several people.
    assert!(posts.len() >= 40, "{} posts", posts.len());
    let authors: HashSet<usize> = posts.iter().map(|said| said.person).collect();
    assert!(authors.len() >= 5, "{} authors", authors.len());
    assert!(
        whole
            .iter()
            .any(|said| matches!(said.event, Event::React { .. }))
    );
    // Replies and reactions point at lines said before them.
    let said_at = |author: AccountId, at: Timestamp| {
        lobby.between(start - SPAN_MS, start + HOUR).iter().any(|said| {
            matches!(said.event, Event::Post { author: a, at: t, .. } if a == author && t == at)
        })
    };
    for said in &whole {
        let target = match &said.event {
            Event::Post {
                reply_to: Some(target),
                at,
                ..
            } => Some((*target, *at)),
            Event::React { target, at, .. } => Some((*target, *at)),
            Event::Edit {
                author,
                said_at: when,
                at,
                ..
            } => Some((
                Target::Said {
                    author: *author,
                    at: *when,
                },
                *at,
            )),
            Event::Post { .. } => None,
        };
        if let Some((Target::Said { author, at }, when)) = target {
            assert!(at < when);
            assert!(said_at(author, at));
        }
    }
    // Every post is typed first, and its author is shown typing meanwhile.
    for said in &posts {
        let from = said.typing_from.unwrap();
        assert!(from < said.at);
        let typing = lobby.typing(from);
        assert!(
            typing.len() == MAX_TYPING
                || typing.contains(&AuthorName::trusted(
                    PEOPLE[said.person].username.to_owned()
                )),
            "{typing:?}"
        );
    }
}

#[test]
fn missing_people_and_rooms_are_left_out() {
    let mut world = world();
    let gone = 0;
    world.people[gone] = None;
    let quotes = quotes(64_210.0);
    let lobby = play(&world, 0, &quotes);
    let start = DAY_START + 10 * HOUR;
    assert!(
        lobby
            .between(start, start + 3 * HOUR)
            .iter()
            .all(|said| said.person != gone)
    );
}

#[test]
fn a_line_keeps_its_quote_and_lends_it_to_no_other() {
    let at = DAY_START + 9 * HOUR;
    let first = Quotes {
        now: at,
        ..quotes(100.0)
    };
    assert_eq!(first.at("ETH", at).unwrap().price, 100.0);
    // A line still to come shows its author typing, but keeps no quote.
    assert_eq!(first.at("ETH", at + 1).unwrap().price, 100.0);
    let offline = Quotes {
        lines: first.lines,
        ..unquoted()
    };
    assert_eq!(offline.at("ETH", at).unwrap().price, 100.0);
    for later in [1, 1_000, MINUTE_MS, 8 * MINUTE_MS, 2 * HOUR] {
        assert_eq!(offline.at("ETH", at + later), None, "{later}");
    }
    assert_eq!(quotes(1.0).at("NOPE", at), None);
}

#[test]
fn losing_prices_only_leaves_priced_lines_out() {
    let world = world();
    let start = DAY_START + 13 * HOUR;
    let key = |said: &Said| (said.at, said.person, format!("{:?}", said.event));
    let mut left_out = 0;
    for room in 0..ROOMS.len() {
        let all = |quotes: &Quotes| -> Vec<_> {
            let play = play(&world, room, quotes);
            play.between(start, start + 2 * HOUR)
                .iter()
                .map(key)
                .collect()
        };
        let online = all(&quotes(123_456.0));
        let offline = all(&unquoted());
        left_out += online.len() - offline.len();
        assert!(offline.iter().all(|said| online.contains(said)));
        // Longer or shorter prices move nothing.
        let times = |said: Vec<(i64, usize, String)>| -> Vec<_> {
            said.into_iter()
                .filter(|(.., event)| event.starts_with("Post"))
                .map(|(at, person, _)| (at, person))
                .collect()
        };
        assert_eq!(times(online), times(all(&quotes(0.5))));
    }
    assert!(left_out > 0);
}

struct NoPictures;

#[async_trait]
impl PictureSource for NoPictures {
    async fn fetch(&self, _: &str) -> Option<Vec<u8>> {
        None
    }
}

/// A simulation over memory stores, without pictures or quotes.
pub(super) fn simulation() -> (MockChat, Arc<crate::chat::store::MemoryChatStore>) {
    let accounts = Arc::new(crate::store::MemoryStore::default());
    let store = Arc::new(crate::chat::store::MemoryChatStore::new(
        accounts.clone(),
        Arc::new(crate::notifications::store::MemoryNotificationStore::default()),
    ));
    let chat = MockChat::new(
        store.clone(),
        store.clone(),
        spam::Moderation {
            moderation: store.clone(),
            reports: store.clone(),
            blocks: store.clone(),
        },
        accounts,
        None,
        Arc::new(NoPictures),
        Arc::new(DemoPrices::new(None)),
    );
    (chat, store)
}

/// The whole path over a long outage: chat store, simulation, price reader and market.
#[tokio::test]
async fn a_long_outage_stops_quotes_within_a_minute_and_recovery_resumes_them() {
    use crate::{
        chat::store::MemoryChatStore, mock::prices::fixture::FixtureMarket,
        notifications::store::MemoryNotificationStore, store::MemoryStore,
    };
    let mut now = DAY_START + 13 * HOUR;
    let market = Arc::new(FixtureMarket::at(now));
    let accounts = Arc::new(MemoryStore::default());
    let store = Arc::new(MemoryChatStore::new(
        accounts.clone(),
        Arc::new(MemoryNotificationStore::default()),
    ));
    let prices = Arc::new(DemoPrices::new(Some(market.clone())));
    let chat = MockChat::new(
        store.clone(),
        store.clone(),
        spam::Moderation {
            moderation: store.clone(),
            reports: store.clone(),
            blocks: store.clone(),
        },
        accounts,
        None,
        Arc::new(NoPictures),
        prices,
    );
    let room = room_id(ROOMS.iter().find(|room| room.asset == Some("BTC")).unwrap());
    // Plays every five seconds, as a room stream does, before, during and after an outage.
    let mut said = Vec::new();
    for (failing, minutes) in [(false, 30), (true, 120), (false, 30)] {
        market.fail(failing);
        let mut bodies = Vec::new();
        let began = now;
        for _ in 0..minutes * 12 {
            now += 5_000;
            market.set_now(now);
            chat.advance(room, Timestamp::from_unix_ms(now)).await;
            // The last quote before an outage may be said for a minute, and no longer.
            let since = now - 5_000;
            if !failing || since >= began + 65_000 {
                let new = store
                    .messages(
                        room,
                        person_id(&PEOPLE[0]),
                        MessageRange::Since(Timestamp::from_unix_ms(since)),
                        100,
                    )
                    .await
                    .unwrap();
                bodies.extend(
                    new.into_iter()
                        .filter(|message| message.created_at.unix_ms() > since)
                        .map(|message| message.body),
                );
            }
        }
        said.push(bodies);
    }
    // The fixture's BTC trades from 90,000 to 93,000, a number no other line contains.
    let quoted = |body: &String| {
        ["89,", "90,", "91,", "92,", "93,", "94,"]
            .iter()
            .any(|n| body.contains(n))
    };
    assert!(said[0].iter().any(quoted), "{:?}", said[0]);
    assert!(said[1].len() >= 20, "{} lines", said[1].len());
    assert!(!said[1].iter().any(quoted), "{:?}", said[1]);
    assert!(said[2].iter().any(quoted), "{:?}", said[2]);
}

#[test]
fn without_quotes_people_talk_without_prices() {
    let world = world();
    let start = DAY_START + 13 * HOUR;
    let bodies = |quotes: &Quotes| -> Vec<String> {
        (0..ROOMS.len())
            .flat_map(|room| play(&world, room, quotes).between(start, start + 2 * HOUR))
            .filter_map(|said| match said.event {
                Event::Post { body, .. } | Event::Edit { body, .. } => Some(body),
                Event::React { .. } => None,
            })
            .collect()
    };
    // A price nobody would otherwise write marks every quoted line.
    let quoted = bodies(&quotes(123_456.0));
    assert!(quoted.iter().any(|body| body.contains("123,456")));
    let unquoted = bodies(&unquoted());
    assert!(unquoted.len() >= 100, "{} lines", unquoted.len());
    for body in &unquoted {
        assert!(!body.contains("123,456"), "{body}");
        // An unfilled placeholder would leave its key in the text.
        for key in ["{", " at price", " price,"] {
            assert!(!body.contains(key), "{body}");
        }
    }
    // Every priced template has its placeholders recognised.
    for script in SCRIPTS {
        for line in script.lines {
            let keys = placeholders(line.text);
            assert_eq!(
                priced(line.text),
                keys.iter().any(|key| MARKET_KEYS[1..].contains(key)),
                "{}",
                line.text
            );
        }
    }
}

/// The people find assets by word, and "it's" has the word "s": a one letter symbol here would
/// make ordinary messages read as about a market.
#[test]
fn no_asset_the_people_talk_about_is_one_letter() {
    assert!(ASSETS.iter().all(|asset| asset.len() > 1));
}
