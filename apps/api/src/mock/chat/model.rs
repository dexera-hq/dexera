//! The shapes of the simulated chat: people, the rooms they hang out in, and the conversations
//! they have. `content` holds the values; the engine in `mod.rs` schedules them.

use crate::chat::Reaction;

/// Where a simulated person's profile picture comes from. Pictures are fetched once into the
/// picture store in local development; a person whose picture cannot be fetched shows initials.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Picture {
    /// A photo portrait from `i.pravatar.cc`, by its image number (1 to 70).
    Photo(u8),
    /// A DiceBear illustration in this style, seeded with the username: `adventurer` and
    /// `lorelei` (anime-like), `notionists`, `big-ears`, `micah`, `open-peeps`, `personas`,
    /// `pixel-art`, `fun-emoji`, `thumbs` or `bottts`.
    Drawn(&'static str),
    /// A RoboHash image from this set: `set1` (robots), `set2` (monsters) or `set4` (cats).
    Robohash(&'static str),
    /// No picture: the chat shows initials.
    Initials,
}

/// The simulated rooms. Each person hangs out in a few of them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hangout {
    Lobby,
    Bitcoin,
    Ethereum,
    Solana,
    Perps,
    Memecoins,
    OffTopic,
}

/// How a person writes. The engine applies it to every line they say.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Voice {
    /// Exactly as written.
    Plain,
    /// Lowercase, without a final period.
    Lowercase,
    /// Lowercase, without a final period or apostrophes ("dont", "im").
    Casual,
    /// A capital first letter and a final period when a line ends in a letter or digit.
    Proper,
}

/// A simulated person.
#[derive(Debug, Clone, Copy)]
pub struct Person {
    /// 3 to 20 ASCII letters, digits or underscores, unique ignoring case.
    pub username: &'static str,
    pub picture: Picture,
    /// Hours east of UTC where they live, from -10 to 12. People are around from about 8:00 to
    /// 1:00 their time, so someone is always talking.
    pub utc_offset: i8,
    /// Around from about 13:00 to 5:00 their time instead.
    pub night_owl: bool,
    /// How often they talk compared with others, from 0.4 to 1.8.
    pub chattiness: f32,
    /// The rooms they talk in, the first most.
    pub hangouts: &'static [Hangout],
    pub voice: Voice,
}

/// What a conversation is about, so rooms pick fitting ones.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Topic {
    /// Hellos, gm and gn, small talk about the day.
    Greeting,
    /// Price action of the scene's asset: moves, levels, sentiment.
    Market,
    /// Positions, leverage, funding, liquidations, entries and exits.
    Trading,
    /// The asset's chain and ecosystem: upgrades, fees, wallets, apps, airdrops.
    Tech,
    /// Memecoins, jokes, degen culture.
    Memes,
    /// Anything but crypto: food, games, anime, music, sport, work, weather.
    Life,
}

/// One line of a conversation.
#[derive(Debug, Clone, Copy)]
pub struct Line {
    /// Who says it, from 0 to 3. Role 0 opens the conversation; roles are numbered in the order
    /// they first speak.
    pub role: u8,
    /// The text, with placeholders:
    ///
    /// - `{asset}`: the asset the scene is about, such as `BTC`.
    /// - `{price}`: its simulated price when the line is said, such as `64,210` or `0.1832`.
    /// - `{change}`: its change over 24 hours, such as `+2.4%` or `-1.1%`.
    /// - `{dir}`: `up` or `down` over 24 hours.
    /// - `{level}`: a round price just above the price; `{floor}`: one just below.
    /// - `{0}` to `{3}`: the username of a role; `{@0}` to `{@3}`: the same as a mention.
    pub text: &'static str,
    /// The index of an earlier line in the same script this line replies to.
    pub reply_to: Option<u8>,
    /// A reaction other people in the room may add to it.
    pub react: Option<Reaction>,
}

impl Line {
    pub const fn new(role: u8, text: &'static str) -> Self {
        Self {
            role,
            text,
            reply_to: None,
            react: None,
        }
    }

    /// Replies to the line at `index` of the same script.
    pub const fn to(self, index: u8) -> Self {
        Self {
            reply_to: Some(index),
            ..self
        }
    }

    /// Invites `reaction` from others.
    pub const fn react(self, reaction: Reaction) -> Self {
        Self {
            react: Some(reaction),
            ..self
        }
    }
}

/// `say(0, "gm")` is `Line::new(0, "gm")`.
pub const fn say(role: u8, text: &'static str) -> Line {
    Line::new(role, text)
}

/// A conversation between two to four people.
#[derive(Debug, Clone, Copy)]
pub struct Script {
    pub topic: Topic,
    /// Two to ten lines.
    pub lines: &'static [Line],
}

/// A line someone says on their own, unprompted.
#[derive(Debug, Clone, Copy)]
pub struct Single {
    pub topic: Topic,
    /// The same placeholders as `Line::text`, except role names.
    pub text: &'static str,
}

/// A simulated room.
#[derive(Debug, Clone, Copy)]
pub struct Room {
    pub name: &'static str,
    pub hangout: Hangout,
    /// The username of the person who created it.
    pub owner: &'static str,
    /// How busy it is compared with the others, from 0.3 to 1.5.
    pub busyness: f32,
    /// The asset its market talk is about, or none to pick one per conversation.
    pub asset: Option<&'static str>,
    /// Topics with their weights.
    pub topics: &'static [(Topic, u8)],
}
