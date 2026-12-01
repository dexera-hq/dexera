//! Simulated people chatting around the clock in simulated public rooms, for local development
//! (`CHAT_SIMULATION=mock`).
//!
//! Forty-one people with usernames and profile pictures (photos, drawn and anime-like avatars,
//! robots, cats, or initials) live in time zones around the world and hang out in seven public
//! rooms. Each room's time is cut into two-minute scenes; whether a scene holds a conversation,
//! which one, who of the room's regulars awake at that hour takes part, and when each line,
//! reaction and typo fix happens are pure functions of the room, the scene and a seed, like the
//! market mock. Prices decide neither what is said nor when, only the text: a line that quotes
//! one is said with the configured market's live price (`mock::prices`), read within the last
//! minute, and is left out when there is none. Its quote is kept for its typo fix alone and
//! never lent to another line. People also answer the real people
//! who talk in their rooms: greetings, questions, mentions and assets get replies, and some
//! messages get reactions.
//!
//! Unlike the other mocks, the simulation writes what it plays: its people are accounts, its
//! rooms are public rooms, and its messages are rows, so real people can read, reply and react
//! to them like any other. A room is played lazily when someone reads it, from where it was last
//! played (at most an hour back) to now, in one transaction claimed against concurrent requests,
//! so every simulated message is stored once. Who is typing is computed, not stored: someone is
//! typing in the seconds before a line they are about to say.
//!
//! Now and then someone advertises a scam, and the others report, block and moderate it (`spam`).

pub mod content;
pub mod model;
pub mod spam;

use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use async_trait::async_trait;
use futures_util::future::join_all;

use super::{
    hash, market,
    prices::{ASSETS, DemoPrices, FRESH},
    seed, unit,
};
use crate::{
    auth::credentials::Username,
    avatar::{image::AvatarImage, store::PictureStore},
    chat::{
        AuthorName, ChatSimulation, Reaction, author_name,
        store::{ChatStore, MessageRange, MessageRecord},
    },
    clock::Timestamp,
    store::{AccountId, AuthStore, AvatarId, MessageId, RoomId, StoreResult},
};
use content::{
    ACKS, ASSET_REPLIES, GREETING_REPLIES, MENTION_REPLIES, PEOPLE, QUESTION_REPLIES, ROOMS,
    SCRIPTS, SINGLES,
};
use model::{Hangout, Person, Picture, Room, Topic, Voice};
use spam::Moderation;

/// Simulated addresses use a reserved domain that can never receive mail.
pub const EMAIL_DOMAIN: &str = "simulated.dexera.invalid";
const SCENE_MS: i64 = 120_000;
/// Everything a scene starts happens within this long of its start.
const SPAN_MS: i64 = 360_000;
/// A room read for the first time, or after a long quiet, is played this far back.
const BACKFILL: Duration = Duration::from_secs(60 * 60);
/// Events stored at most per play; the oldest beyond it are dropped.
const MAX_EVENTS: usize = 400;
/// Simulated people answer a real message within this long.
const RESPONSE_MS: i64 = 40_000;
/// A room is marked played at least this often, even when nothing happened.
const MARK_MS: i64 = 60_000;
/// Pictures fetched at once at most per `tend` (every missing one); each fetch gives up after
/// a moment and is tried again later.
const PICTURES_PER_TEND: usize = 40;
/// A picture is not fetched again after this many failures.
const PICTURE_ATTEMPTS: u8 = 3;
/// People shown typing at most.
const MAX_TYPING: usize = 3;
/// A line's quote is kept this many minutes, past its typo fix and the longest backfill.
const QUOTE_MINUTES: i64 = 90;
const MINUTE_MS: i64 = 60_000;
/// Placeholders filled from a quote.
const PRICED: [&str; 5] = ["{price}", "{change}", "{dir}", "{level}", "{floor}"];

/// Whether a template quotes a price.
fn priced(template: &str) -> bool {
    PRICED.iter().any(|key| template.contains(key))
}

/// Sizes a priced line while its timing is worked out, so timing never depends on prices.
const SIZING: market::Quote = market::Quote {
    price: 1_000.0,
    change: 1.0,
};

/// The quotes one play uses: the live ones read within `FRESH` of `now`, and those that lines
/// already said were given.
struct Quotes {
    now: i64,
    live: BTreeMap<&'static str, market::Quote>,
    lines: Mutex<BTreeMap<(&'static str, i64), market::Quote>>,
}

impl Quotes {
    /// The quote of `asset` for the line said at `at_ms`: the line's own once it has one,
    /// otherwise the live one. A line still to come keeps none: it is quoted when it is said.
    fn at(&self, asset: &str, at_ms: i64) -> Option<market::Quote> {
        let asset = ASSETS.iter().copied().find(|known| *known == asset)?;
        let mut lines = self.lines.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(quote) = lines.get(&(asset, at_ms)) {
            return Some(*quote);
        }
        let quote = *self.live.get(asset)?;
        if at_ms <= self.now {
            lines.insert((asset, at_ms), quote);
        }
        Some(quote)
    }
}

/// A message a simulated event points at.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Target {
    /// A stored message, such as a real person's.
    Message(MessageId),
    /// A simulated line, by its author and time; no simulated person says two lines at once.
    Said { author: AccountId, at: Timestamp },
}

/// What the simulation writes to a room.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    Post {
        author: AccountId,
        at: Timestamp,
        body: String,
        reply_to: Option<Target>,
    },
    /// A typo fixed by its author.
    Edit {
        author: AccountId,
        said_at: Timestamp,
        at: Timestamp,
        body: String,
    },
    React {
        target: Target,
        by: AccountId,
        reaction: Reaction,
        at: Timestamp,
    },
}

impl Event {
    pub fn at(&self) -> Timestamp {
        match self {
            Self::Post { at, .. } | Self::Edit { at, .. } | Self::React { at, .. } => *at,
        }
    }
}

/// A simulated person as storage seeds them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SeedPerson {
    pub id: AccountId,
    pub username: Username,
    pub email: String,
}

/// A simulated room as storage seeds it: public, owned by a simulated person.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SeedRoom {
    pub id: RoomId,
    pub name: crate::chat::RoomName,
    pub owner: AccountId,
}

/// The simulated records that exist after seeding.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Seeded {
    /// People with the picture they show.
    pub people: Vec<(AccountId, Option<AvatarId>)>,
    pub rooms: Vec<RoomId>,
}

/// Storage the simulation writes through. D1 in Workers, the memory store in tests.
#[async_trait]
pub trait SimulationStore: Send + Sync {
    /// Adds the people and rooms that do not exist yet, skipping any whose username, address or
    /// room name someone else has, and returns which of them exist.
    async fn seed(
        &self,
        people: &[SeedPerson],
        rooms: &[SeedRoom],
        now: Timestamp,
    ) -> StoreResult<Seeded>;
    /// How far the room has been played.
    async fn played_until(&self, room: RoomId) -> StoreResult<Option<Timestamp>>;
    /// Stores the events in order, each at the room's next revision, and marks the room played
    /// to `to`, unless it has been played past `from` since that was read: then nothing changes
    /// and the result is false. Events naming a message or person that does not exist do
    /// nothing. Posts notify the people they mention (`chat::Mentions`), as real posts do.
    async fn play(
        &self,
        room: RoomId,
        from: Option<Timestamp>,
        to: Timestamp,
        events: &[Event],
    ) -> StoreResult<bool>;
}

/// Fetches pictures for simulated people. The Worker fetches them over HTTPS; tests serve one.
#[async_trait]
pub trait PictureSource: Send + Sync {
    /// The bytes at `url`, or None when they cannot be fetched.
    async fn fetch(&self, url: &str) -> Option<Vec<u8>>;
}

/// Where a person's picture is fetched from.
pub fn picture_url(person: &Person) -> Option<String> {
    let name = person.username;
    match person.picture {
        Picture::Photo(number) => Some(format!("https://i.pravatar.cc/128?img={number}")),
        Picture::Drawn(style) => Some(format!(
            "https://api.dicebear.com/9.x/{style}/png?seed={name}&size=128"
        )),
        Picture::Robohash(set) => Some(format!(
            "https://robohash.org/{name}.png?set={set}&size=128x128"
        )),
        Picture::Initials => None,
    }
}

/// The id a simulated person or room always has.
pub fn person_id(person: &Person) -> AccountId {
    AccountId::derived(&format!(
        "dexera-chat-simulation/person/{}",
        person.username
    ))
}

pub fn room_id(room: &Room) -> RoomId {
    RoomId::derived(&format!("dexera-chat-simulation/room/{}", room.name))
}

/// What exists of the simulation, by index into `PEOPLE` and `ROOMS`.
#[derive(Debug, Clone)]
struct World {
    people: Vec<Option<AccountId>>,
    rooms: Vec<Option<RoomId>>,
    /// People whose picture is still to fetch, with failed attempts.
    pictures: Vec<(usize, u8)>,
}

impl World {
    fn person_at(&self, id: AccountId) -> Option<usize> {
        self.people.iter().position(|person| *person == Some(id))
    }
}

/// The simulation over a store, an account store for pictures, and a picture source.
pub struct MockChat {
    chat: Arc<dyn ChatStore>,
    store: Arc<dyn SimulationStore>,
    moderation: Moderation,
    accounts: Arc<dyn AuthStore>,
    pictures: Option<Arc<dyn PictureStore>>,
    source: Arc<dyn PictureSource>,
    prices: Arc<DemoPrices>,
    /// Seeded once per isolate.
    world: Mutex<Option<World>>,
    /// The quotes given to lines said recently, by asset and time.
    quotes: Mutex<BTreeMap<(&'static str, i64), market::Quote>>,
}

impl MockChat {
    pub fn new(
        chat: Arc<dyn ChatStore>,
        store: Arc<dyn SimulationStore>,
        moderation: Moderation,
        accounts: Arc<dyn AuthStore>,
        pictures: Option<Arc<dyn PictureStore>>,
        source: Arc<dyn PictureSource>,
        prices: Arc<DemoPrices>,
    ) -> Self {
        Self {
            chat,
            store,
            moderation,
            accounts,
            pictures,
            source,
            prices,
            world: Mutex::new(None),
            quotes: Mutex::new(BTreeMap::new()),
        }
    }

    /// The quotes for a play at `now`, from the shared price reader.
    async fn quotes(&self, now: Timestamp) -> Quotes {
        let live = self
            .prices
            .live(now)
            .await
            .into_iter()
            .filter(|(_, quote)| quote.read_at + FRESH >= now && quote.read_at <= now)
            .map(|(asset, quote)| {
                let price = quote.price;
                (
                    asset,
                    market::Quote {
                        price: price.last,
                        change: price.change_24h() * 100.0,
                    },
                )
            })
            .collect();
        let lines = self
            .quotes
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone();
        Quotes {
            now: now.unix_ms(),
            live,
            lines: Mutex::new(lines),
        }
    }

    /// Keeps the quotes a play gave to lines, dropping old ones.
    fn keep_quotes(&self, quotes: Quotes, now: Timestamp) {
        let oldest = now.unix_ms() - QUOTE_MINUTES * MINUTE_MS;
        let said = quotes
            .lines
            .into_inner()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut lines = self
            .quotes
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        // Merged, since another room may have been played meanwhile; a line's first quote stays.
        for (line, quote) in said {
            lines.entry(line).or_insert(quote);
        }
        lines.retain(|(_, at), _| *at >= oldest);
    }

    fn world(&self) -> Option<World> {
        self.world
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    fn set_world(&self, world: World) {
        *self
            .world
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(world);
    }

    async fn seed_world(&self, now: Timestamp) -> StoreResult<World> {
        if let Some(world) = self.world() {
            return Ok(world);
        }
        let people: Vec<SeedPerson> = PEOPLE
            .iter()
            .filter_map(|person| {
                Some(SeedPerson {
                    id: person_id(person),
                    username: Username::parse(person.username)?,
                    email: format!("{}@{EMAIL_DOMAIN}", person.username.to_ascii_lowercase()),
                })
            })
            .collect();
        let rooms: Vec<SeedRoom> = ROOMS
            .iter()
            .filter_map(|room| {
                let owner = PEOPLE.iter().find(|person| person.username == room.owner)?;
                Some(SeedRoom {
                    id: room_id(room),
                    name: crate::chat::RoomName::parse(room.name)?,
                    owner: person_id(owner),
                })
            })
            .collect();
        let seeded = self.store.seed(&people, &rooms, now).await?;
        let world = World {
            people: PEOPLE
                .iter()
                .map(|person| {
                    let id = person_id(person);
                    seeded
                        .people
                        .iter()
                        .any(|(seeded, _)| *seeded == id)
                        .then_some(id)
                })
                .collect(),
            rooms: ROOMS
                .iter()
                .map(|room| {
                    let id = room_id(room);
                    seeded.rooms.contains(&id).then_some(id)
                })
                .collect(),
            pictures: PEOPLE
                .iter()
                .enumerate()
                .filter(|(_, person)| {
                    let id = person_id(person);
                    picture_url(person).is_some()
                        && seeded
                            .people
                            .iter()
                            .any(|(seeded, avatar)| *seeded == id && avatar.is_none())
                })
                .map(|(index, _)| (index, 0))
                .collect(),
        };
        tracing::info!(
            people = seeded.people.len(),
            rooms = seeded.rooms.len(),
            "chat_simulation_seeded"
        );
        self.set_world(world.clone());
        Ok(world)
    }

    /// Fetches a few missing pictures into the picture store.
    async fn fetch_pictures(&self, world: &World) {
        let Some(pictures) = &self.pictures else {
            return;
        };
        let batch: Vec<(usize, u8)> = world
            .pictures
            .iter()
            .copied()
            .take(PICTURES_PER_TEND)
            .collect();
        if batch.is_empty() {
            return;
        }
        let results = join_all(batch.iter().map(|(index, _)| async move {
            let person = &PEOPLE[*index];
            let account = world.people[*index]?;
            let bytes = self.source.fetch(&picture_url(person)?).await?;
            let image = AvatarImage::from_bytes(bytes)?;
            let avatar = AvatarId::new();
            pictures.put(avatar, &image).await.ok()?;
            let replaced = self.accounts.set_avatar(account, Some(avatar)).await.ok()?;
            // Another request fetched it at the same time; keep one.
            if let Some(replaced) = replaced {
                let _ = pictures.delete(replaced).await;
            }
            Some(())
        }))
        .await;
        let mut guard = self
            .world
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(world) = guard.as_mut() {
            for ((index, _), result) in batch.iter().zip(results) {
                let Some(entry) = world.pictures.iter_mut().position(|(at, _)| at == index) else {
                    continue;
                };
                if result.is_some() {
                    world.pictures.remove(entry);
                } else {
                    world.pictures[entry].1 += 1;
                    if world.pictures[entry].1 >= PICTURE_ATTEMPTS {
                        tracing::warn!("chat_simulation_picture_unavailable");
                        world.pictures.remove(entry);
                    }
                }
            }
        }
    }

    async fn play(&self, room: RoomId, now: Timestamp) -> StoreResult<Vec<AuthorName>> {
        let world = self.seed_world(now).await?;
        let Some(index) = world.rooms.iter().position(|id| *id == Some(room)) else {
            return Ok(Vec::new());
        };
        let played = self.store.played_until(room).await?;
        let from = played.map_or(now - BACKFILL, |played| played.max(now - BACKFILL));
        // Real messages the simulated people may still answer, by anyone not simulated. Any
        // viewer will do: only their text and author are read.
        let real: Vec<MessageRecord> = self
            .chat
            .messages(
                room,
                person_id(&PEOPLE[0]),
                MessageRange::Since(Timestamp::from_unix_ms(
                    from.unix_ms().min(now.unix_ms()) - RESPONSE_MS,
                )),
                100,
            )
            .await?
            .into_iter()
            .filter(|message| world.person_at(message.author).is_none())
            .collect();
        let quotes = self.quotes(now).await;
        let play = Play {
            world: &world,
            index,
            real: &real,
            quotes: &quotes,
        };
        if played.is_none_or(|played| played < now) {
            let mut events: Vec<Event> = play
                .between(from.unix_ms(), now.unix_ms())
                .into_iter()
                .map(|said| said.event)
                .collect();
            if events.len() > MAX_EVENTS {
                events.drain(..events.len() - MAX_EVENTS);
            }
            let stale = played.is_none_or(|played| now.unix_ms() - played.unix_ms() >= MARK_MS);
            let steps = play.steps(from.unix_ms(), now.unix_ms());
            if (!events.is_empty() || !steps.is_empty() || stale)
                && self.store.play(room, played, now, &events).await?
            {
                // Through the same stores and the same matrix as a real person's.
                for step in steps {
                    self.take(room, &step).await?;
                }
            }
        }
        let typing = play.typing(now.unix_ms());
        self.keep_quotes(quotes, now);
        Ok(typing)
    }
}

#[async_trait]
impl ChatSimulation for MockChat {
    async fn prepare(&self, now: Timestamp) {
        // Listing rooms happens as the chat opens, before any room is read, so a first batch of
        // pictures is ready for the first history; a stream fetches the rest.
        self.tend(now).await;
    }

    async fn tend(&self, now: Timestamp) {
        match self.seed_world(now).await {
            Ok(world) => self.fetch_pictures(&world).await,
            Err(_) => tracing::error!("chat_simulation_unavailable"),
        }
    }

    async fn advance(&self, room: RoomId, now: Timestamp) -> Vec<AuthorName> {
        self.play(room, now).await.unwrap_or_else(|_| {
            tracing::error!("chat_simulation_unavailable");
            Vec::new()
        })
    }
}

/// Something a simulated person does at a time, with when they start typing it.
#[derive(Debug, Clone)]
struct Said {
    at: i64,
    typing_from: Option<i64>,
    person: usize,
    event: Event,
}

/// One room's simulation over what exists.
struct Play<'a> {
    world: &'a World,
    /// Index into `ROOMS`.
    index: usize,
    /// Recent messages by real people.
    real: &'a [MessageRecord],
    quotes: &'a Quotes,
}

impl Play<'_> {
    fn room(&self) -> &'static Room {
        &ROOMS[self.index]
    }

    fn seed(&self) -> u64 {
        seed("dexera-chat-simulation") ^ seed(self.room().name)
    }

    /// The room's regulars that exist, by index into `PEOPLE`.
    fn regulars(&self) -> Vec<usize> {
        let hangout = self.room().hangout;
        (0..PEOPLE.len())
            .filter(|index| {
                self.world.people[*index].is_some()
                    && PEOPLE[*index].username != spam::SPAMMER
                    && PEOPLE[*index].hangouts.contains(&hangout)
            })
            .collect()
    }

    /// Everything said in the room after `from` up to `to`, in time order.
    fn between(&self, from: i64, to: i64) -> Vec<Said> {
        let mut said = Vec::new();
        let first = (from - SPAN_MS).div_euclid(SCENE_MS);
        let last = to.div_euclid(SCENE_MS);
        for scene in first..=last {
            self.scene(scene, &mut said);
        }
        self.responses(&mut said);
        said.retain(|item| item.at > from && item.at <= to);
        said.sort_by_key(|item| item.at);
        said
    }

    /// Who is typing at `now`: anyone about to say a line.
    fn typing(&self, now: i64) -> Vec<AuthorName> {
        let mut names: Vec<AuthorName> = Vec::new();
        for said in self.between(now, now + 30_000) {
            if said.typing_from.is_some_and(|from| from <= now) {
                let name = AuthorName::trusted(PEOPLE[said.person].username.to_owned());
                if !names.contains(&name) {
                    names.push(name);
                }
            }
        }
        names.truncate(MAX_TYPING);
        names
    }

    fn id(&self, person: usize) -> AccountId {
        self.world.people[person].unwrap_or_default()
    }

    /// Plays one scene: maybe a conversation, maybe a line someone says on their own.
    fn scene(&self, scene: i64, out: &mut Vec<Said>) {
        let room = self.room();
        let start = scene * SCENE_MS;
        let scene_seed = hash(self.seed(), scene);
        let draw = |key: i64| unit(scene_seed, key);
        let online: Vec<usize> = self
            .regulars()
            .into_iter()
            .filter(|person| awake(&PEOPLE[*person], start))
            .collect();
        if let Some(spam) = self.spam(scene) {
            let mut said = self.post(spam.by, spam.at, spam.text.to_owned(), None);
            said.typing_from = Some(spam.at - typing_ms(&PEOPLE[spam.by], spam.text));
            out.push(said);
        }
        if online.is_empty() {
            return;
        }
        let activity = (f64::from(room.busyness) * (0.3 + 0.07 * online.len() as f64)).min(0.95);
        if draw(1) < activity {
            self.conversation(scene_seed, start, &online, out);
        }
        if draw(2) < 0.3 * f64::from(room.busyness) {
            let topic = pick_topic(room, draw(3));
            let at = start + (draw(6) * SCENE_MS as f64) as i64;
            let asset = room
                .asset
                .unwrap_or(ASSETS[index_of(ASSETS.len(), draw(7))]);
            let singles: Vec<&str> = SINGLES
                .iter()
                .filter(|single| single.topic == topic)
                .map(|single| single.text)
                .collect();
            if let (Some(text), Some(person)) = (
                pick(&singles, draw(4)),
                weighted_person(&online, room.hangout, draw(5)),
            ) {
                let voice = PEOPLE[person].voice;
                let typing = typing_ms(&PEOPLE[person], &sized(text, voice, asset, &[]));
                let Some(body) = render(text, voice, asset, at, &[], self.quotes) else {
                    return;
                };
                let mut said = self.post(person, at, body, None);
                said.typing_from = Some(at - typing);
                out.push(said);
            }
        }
    }

    fn conversation(&self, scene_seed: u64, start: i64, online: &[usize], out: &mut Vec<Said>) {
        let room = self.room();
        let draw = |key: i64| unit(scene_seed, key);
        let topic = pick_topic(room, draw(10));
        let asset = room
            .asset
            .unwrap_or(ASSETS[index_of(ASSETS.len(), draw(12))]);
        let scripts: Vec<usize> = (0..SCRIPTS.len())
            .filter(|index| SCRIPTS[*index].topic == topic)
            .collect();
        if scripts.is_empty() {
            return;
        }
        // The drawn script, or the next of the topic that the people awake can cast.
        let first = index_of(scripts.len(), draw(11));
        let Some(script) = (0..scripts.len())
            .map(|offset| &SCRIPTS[scripts[(first + offset) % scripts.len()]])
            .find(|script| roles(script.lines) <= online.len())
        else {
            return;
        };
        let mut pool: Vec<usize> = online.to_vec();
        let mut cast: Vec<usize> = Vec::new();
        for role in 0..roles(script.lines) {
            let Some(person) = weighted_person(&pool, room.hangout, draw(20 + role as i64)) else {
                return;
            };
            pool.retain(|other| *other != person);
            cast.push(person);
        }
        let names: Vec<&str> = cast.iter().map(|person| PEOPLE[*person].username).collect();
        let mut time = start + (draw(13) * 40_000.0) as i64;
        let mut times: Vec<i64> = Vec::new();
        for (index, line) in script.lines.iter().enumerate() {
            let key = 100 + index as i64 * 16;
            let person = cast[usize::from(line.role)];
            let voice = PEOPLE[person].voice;
            let typing = typing_ms(&PEOPLE[person], &sized(line.text, voice, asset, &names));
            if index > 0 {
                let think = if line.reply_to.is_some() {
                    800.0 + draw(key) * 4_000.0
                } else {
                    1_500.0 + draw(key) * 11_000.0
                };
                time += think as i64 + typing;
            }
            if time > start + SPAN_MS - 60_000 {
                break;
            }
            times.push(time);
            // No fresh price to quote: the line is left out and the rest keep their times.
            let Some(body) = render(line.text, voice, asset, time, &names, self.quotes) else {
                continue;
            };
            let reply_to = line
                .reply_to
                .and_then(|to| times.get(usize::from(to)).map(|at| (to, *at)))
                .map(|(to, at)| Target::Said {
                    author: self.id(cast[usize::from(script.lines[usize::from(to)].role)]),
                    at: Timestamp::from_unix_ms(at),
                });
            // Now and then a line goes out with a typo its author fixes moments later.
            let typo = (body.chars().count() >= 14 && draw(key + 1) < 0.06)
                .then(|| typo(&body, draw(key + 2)))
                .flatten();
            let mut said = self.post(person, time, typo.clone().unwrap_or(body.clone()), reply_to);
            said.typing_from = Some(time - typing);
            out.push(said);
            if typo.is_some() {
                let at = time + 4_000 + (draw(key + 3) * 14_000.0) as i64;
                out.push(Said {
                    at,
                    typing_from: None,
                    person,
                    event: Event::Edit {
                        author: self.id(person),
                        said_at: Timestamp::from_unix_ms(time),
                        at: Timestamp::from_unix_ms(at),
                        body,
                    },
                });
            }
            let target = Target::Said {
                author: self.id(person),
                at: Timestamp::from_unix_ms(time),
            };
            let others: Vec<usize> = online
                .iter()
                .copied()
                .filter(|other| *other != person)
                .collect();
            match line.react {
                Some(reaction) => {
                    let count = match draw(key + 4) {
                        value if value < 0.25 => 0,
                        value if value < 0.6 => 1,
                        value if value < 0.85 => 2,
                        _ => 3,
                    };
                    self.reactions(
                        target,
                        reaction,
                        time,
                        &others,
                        count,
                        scene_seed,
                        key + 5,
                        out,
                    );
                }
                None if draw(key + 4) < 0.06 => {
                    let reaction = [Reaction::Like, Reaction::Laugh, Reaction::Fire]
                        [index_of(3, draw(key + 5))];
                    self.reactions(target, reaction, time, &others, 1, scene_seed, key + 6, out);
                }
                None => {}
            }
        }
    }

    /// `count` of `people` react to a line said at `at`.
    #[allow(clippy::too_many_arguments, reason = "an internal step of one scene")]
    fn reactions(
        &self,
        target: Target,
        reaction: Reaction,
        at: i64,
        people: &[usize],
        count: usize,
        draw_seed: u64,
        key: i64,
        out: &mut Vec<Said>,
    ) {
        let mut pool = people.to_vec();
        for step in 0..count {
            let draw = |offset: i64| unit(draw_seed, key * 8 + step as i64 * 2 + offset);
            if pool.is_empty() {
                return;
            }
            let person = pool.remove(index_of(pool.len(), draw(0)));
            let when = at + 2_000 + (draw(1) * 35_000.0) as i64;
            out.push(Said {
                at: when,
                typing_from: None,
                person,
                event: Event::React {
                    target,
                    by: self.id(person),
                    reaction,
                    at: Timestamp::from_unix_ms(when),
                },
            });
        }
    }

    /// Answers to real people: their greetings, questions, mentions and assets, and some
    /// reactions.
    fn responses(&self, out: &mut Vec<Said>) {
        let room = self.room();
        let regulars = self.regulars();
        for message in self.real {
            let message_seed = hash(self.seed(), message.id.get());
            let draw = |key: i64| unit(message_seed, key);
            let posted = message.created_at.unix_ms();
            let awake_now: Vec<usize> = regulars
                .iter()
                .copied()
                .filter(|person| awake(&PEOPLE[*person], posted))
                .collect();
            let around = if awake_now.is_empty() {
                regulars.clone()
            } else {
                awake_now
            };
            let name = author_name(message.author_name.clone(), &message.author);
            let text = message.body.to_lowercase();
            let words: Vec<&str> = text
                .split(|c: char| !(c.is_alphanumeric() || c == '_'))
                .filter(|word| !word.is_empty())
                .collect();
            let mentioned = (0..PEOPLE.len()).find(|person| {
                self.world.people[*person].is_some()
                    && words.contains(&PEOPLE[*person].username.to_lowercase().as_str())
            });
            let asset = ASSETS
                .iter()
                .find(|asset| words.contains(&asset.to_lowercase().as_str()))
                .copied();
            let greeting = words.first().is_some_and(|word| {
                [
                    "hi", "hey", "hello", "gm", "yo", "sup", "hiya", "morning", "evening",
                ]
                .contains(word)
            });
            let question = text.contains('?');
            let reply = Target::Message(message.id);
            let replied_asset = asset.or(room.asset).unwrap_or("BTC");
            let answer: Option<(usize, &str, Option<Target>)> = if let Some(person) = mentioned {
                pick(MENTION_REPLIES, draw(1)).map(|text| (person, text, Some(reply)))
            } else if greeting && draw(2) < 0.85 {
                weighted_person(&around, room.hangout, draw(3))
                    .zip(pick(GREETING_REPLIES, draw(4)))
                    .map(|(person, text)| (person, text, None))
            } else if asset.is_some() && draw(2) < 0.6 {
                weighted_person(&around, room.hangout, draw(3))
                    .zip(pick(ASSET_REPLIES, draw(4)))
                    .map(|(person, text)| (person, text, Some(reply)))
            } else if question && draw(2) < 0.7 {
                weighted_person(&around, room.hangout, draw(3))
                    .zip(pick(QUESTION_REPLIES, draw(4)))
                    .map(|(person, text)| (person, text, Some(reply)))
            } else if draw(2) < 0.25 {
                weighted_person(&around, room.hangout, draw(3))
                    .zip(pick(ACKS, draw(4)))
                    .map(|(person, text)| (person, text, None))
            } else {
                None
            };
            if let Some((person, template, reply_to)) = answer {
                let filled = template.replace("{name}", name.as_str());
                let voice = PEOPLE[person].voice;
                let typing = typing_ms(&PEOPLE[person], &sized(&filled, voice, replied_asset, &[]));
                let at = posted + 2_500 + (draw(5) * 6_000.0) as i64 + typing;
                if let Some(body) = render(&filled, voice, replied_asset, at, &[], self.quotes) {
                    let mut said = self.post(person, at, body, reply_to);
                    said.typing_from = Some(at - typing);
                    out.push(said);
                }
            }
            if draw(6) < 0.35 {
                let reaction = [
                    Reaction::Like,
                    Reaction::Like,
                    Reaction::Laugh,
                    Reaction::Fire,
                    Reaction::Eyes,
                    Reaction::Love,
                ][index_of(6, draw(7))];
                let count = 1 + usize::from(draw(8) < 0.4);
                self.reactions(
                    reply,
                    reaction,
                    posted,
                    &around,
                    count,
                    message_seed,
                    3,
                    out,
                );
            }
        }
    }

    fn post(&self, person: usize, at: i64, body: String, reply_to: Option<Target>) -> Said {
        Said {
            at,
            typing_from: None,
            person,
            event: Event::Post {
                author: self.id(person),
                at: Timestamp::from_unix_ms(at),
                body,
                reply_to,
            },
        }
    }
}

/// Whether the person is around at a time: awake in their time zone, and not away that hour.
fn awake(person: &Person, at_ms: i64) -> bool {
    let hour = at_ms.div_euclid(3_600_000);
    let local = (hour + i64::from(person.utc_offset)).rem_euclid(24);
    let awake = if person.night_owl {
        !(5..13).contains(&local)
    } else {
        !(1..8).contains(&local)
    };
    awake && unit(seed(person.username), hour) < 0.8
}

/// How long the person takes to type the text, from their typing speed.
fn typing_ms(person: &Person, body: &str) -> i64 {
    let per_second = 4.0 + 5.0 * unit(seed(person.username), -7);
    let millis = body.chars().count() as f64 / per_second * 1_000.0;
    (millis as i64).clamp(1_200, 15_000)
}

/// The number of people a script needs.
fn roles(lines: &[model::Line]) -> usize {
    lines
        .iter()
        .map(|line| usize::from(line.role) + 1)
        .max()
        .unwrap_or(0)
}

fn index_of(len: usize, draw: f64) -> usize {
    ((draw * len as f64) as usize).min(len.saturating_sub(1))
}

fn pick<'a>(items: &[&'a str], draw: f64) -> Option<&'a str> {
    (!items.is_empty()).then(|| items[index_of(items.len(), draw)])
}

fn pick_topic(room: &Room, draw: f64) -> Topic {
    let total: u32 = room
        .topics
        .iter()
        .map(|(_, weight)| u32::from(*weight))
        .sum();
    let mut target = draw * f64::from(total);
    for (topic, weight) in room.topics {
        target -= f64::from(*weight);
        if target < 0.0 {
            return *topic;
        }
    }
    room.topics
        .first()
        .map_or(Topic::Greeting, |(topic, _)| *topic)
}

/// One of `people`, the chattier and those whose favourite room it is more often.
fn weighted_person(people: &[usize], hangout: Hangout, draw: f64) -> Option<usize> {
    let weight = |person: usize| {
        let person = &PEOPLE[person];
        f64::from(person.chattiness)
            * if person.hangouts.first() == Some(&hangout) {
                1.6
            } else {
                1.0
            }
    };
    let total: f64 = people.iter().map(|person| weight(*person)).sum();
    let mut target = draw * total;
    for person in people {
        target -= weight(*person);
        if target < 0.0 {
            return Some(*person);
        }
    }
    people.last().copied()
}

/// A line as the person writes it at `at_ms`, or None when it quotes a price and there is no
/// fresh one.
fn render(
    template: &str,
    voice: Voice,
    asset: &str,
    at_ms: i64,
    names: &[&str],
    quotes: &Quotes,
) -> Option<String> {
    let quote = match priced(template) {
        true => Some(quotes.at(asset, at_ms)?),
        false => None,
    };
    Some(write(template, voice, asset, names, quote))
}

/// A line of about the length it will have, whatever the price.
fn sized(template: &str, voice: Voice, asset: &str, names: &[&str]) -> String {
    write(template, voice, asset, names, Some(SIZING))
}

/// A line in the person's voice, its placeholders filled. `names` are the cast's usernames.
fn write(
    template: &str,
    voice: Voice,
    asset: &str,
    names: &[&str],
    quote: Option<market::Quote>,
) -> String {
    let template = match voice {
        Voice::Plain | Voice::Proper => template.to_owned(),
        Voice::Lowercase => template.to_lowercase(),
        Voice::Casual => template.to_lowercase().replace('\'', ""),
    };
    let mut text = String::with_capacity(template.len() + 16);
    let mut rest = template.as_str();
    while let Some(open) = rest.find('{') {
        text.push_str(&rest[..open]);
        let Some(close) = rest[open..].find('}') else {
            text.push_str(&rest[open..]);
            rest = "";
            break;
        };
        let key = &rest[open + 1..open + close];
        text.push_str(&fill(key, asset, quote, names).unwrap_or_else(|| key.to_owned()));
        rest = &rest[open + close + 1..];
    }
    text.push_str(rest);
    match voice {
        Voice::Proper => {
            let mut chars = text.chars();
            let mut proper: String = chars
                .next()
                .map(|first| first.to_uppercase().chain(chars).collect())
                .unwrap_or_default();
            if proper.ends_with(|c: char| c.is_alphanumeric()) {
                proper.push('.');
            }
            proper
        }
        Voice::Lowercase | Voice::Casual => text.trim_end_matches('.').to_owned(),
        Voice::Plain => text,
    }
}

fn fill(key: &str, asset: &str, quote: Option<market::Quote>, names: &[&str]) -> Option<String> {
    let role = |value: &str| value.parse::<usize>().ok().and_then(|role| names.get(role));
    match key {
        "asset" => Some(asset.to_owned()),
        "price" => quote.map(|quote| price(quote.price)),
        "change" => quote.map(|quote| format!("{:+.1}%", quote.change)),
        "dir" => quote.map(|quote| if quote.change >= 0.0 { "up" } else { "down" }.to_owned()),
        "level" | "floor" => quote.map(|quote| {
            let step = step(quote.price);
            let level = if key == "level" {
                ((quote.price / step).floor() + 1.0) * step
            } else {
                (quote.price / step).floor() * step
            };
            price(level)
        }),
        _ if key.starts_with('@') => role(&key[1..]).map(|name| format!("@{name}")),
        _ => role(key).map(|name| (*name).to_owned()),
    }
}

/// The round-number step people quote levels in: 1,000 for 64,210, 0.01 for 0.1832.
fn step(price: f64) -> f64 {
    10f64.powi(price.abs().max(1e-9).log10().floor() as i32 - 1)
}

/// A price as people write it: `64,210`, `182.4`, `2.31`, `0.1832`.
fn price(value: f64) -> String {
    if value >= 1_000.0 {
        let whole = value.round() as i64;
        let digits = whole.to_string();
        let mut grouped = String::new();
        for (index, digit) in digits.chars().enumerate() {
            if index > 0 && (digits.len() - index).is_multiple_of(3) {
                grouped.push(',');
            }
            grouped.push(digit);
        }
        grouped
    } else if value >= 100.0 {
        format!("{value:.1}")
    } else if value >= 1.0 {
        format!("{value:.2}")
    } else {
        format!("{value:.4}")
    }
}

/// The text with two letters of one word swapped, as a quick typist might.
fn typo(text: &str, draw: f64) -> Option<String> {
    let mut words: Vec<(usize, &str)> = Vec::new();
    let mut offset = 0;
    for word in text.split(' ') {
        let bytes = word.as_bytes();
        if bytes.len() >= 4
            && bytes.iter().all(u8::is_ascii_lowercase)
            && bytes.windows(2).any(|pair| pair[0] != pair[1])
        {
            words.push((offset, word));
        }
        offset += word.len() + 1;
    }
    let (start, word) = *words.get(index_of(words.len(), draw))?;
    let swaps: Vec<usize> = (0..word.len() - 1)
        .filter(|at| word.as_bytes()[*at] != word.as_bytes()[at + 1])
        .collect();
    let at = swaps[index_of(swaps.len(), (draw * 7.0).fract())];
    let mut bytes = word.as_bytes().to_vec();
    bytes.swap(at, at + 1);
    let mut result = text.to_owned();
    result.replace_range(start..start + word.len(), std::str::from_utf8(&bytes).ok()?);
    Some(result)
}

#[cfg(test)]
mod tests;
