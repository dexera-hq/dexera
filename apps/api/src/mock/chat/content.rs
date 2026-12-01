//! The simulated chat's cast: forty-one people around the world, the seven rooms they hang out in,
//! and the conversations, one-off lines and replies they use.

use super::model::{Hangout, Person, Picture, Room, Script, Single, Topic, Voice, say};
use crate::chat::Reaction;

pub(super) const PEOPLE: &[Person] = &[
    Person {
        username: "mira_k",
        picture: Picture::Drawn("lorelei"),
        utc_offset: 1,
        night_owl: false,
        chattiness: 1.4,
        hangouts: &[Hangout::Lobby, Hangout::Ethereum, Hangout::OffTopic],
        voice: Voice::Lowercase,
    },
    Person {
        username: "fernwood",
        picture: Picture::Photo(12),
        utc_offset: -5,
        night_owl: false,
        chattiness: 0.9,
        hangouts: &[Hangout::Bitcoin, Hangout::Lobby],
        voice: Voice::Proper,
    },
    Person {
        username: "kaito88",
        picture: Picture::Drawn("adventurer"),
        utc_offset: 9,
        night_owl: true,
        chattiness: 1.6,
        hangouts: &[Hangout::Solana, Hangout::Memecoins, Hangout::Perps],
        voice: Voice::Casual,
    },
    Person {
        username: "lena_trades",
        picture: Picture::Photo(5),
        utc_offset: 2,
        night_owl: false,
        chattiness: 1.5,
        hangouts: &[Hangout::Perps, Hangout::Bitcoin, Hangout::Lobby],
        voice: Voice::Lowercase,
    },
    Person {
        username: "sol_sam",
        picture: Picture::Robohash("set4"),
        utc_offset: -8,
        night_owl: true,
        chattiness: 1.2,
        hangouts: &[Hangout::Solana, Hangout::Memecoins, Hangout::OffTopic],
        voice: Voice::Casual,
    },
    Person {
        username: "ozzy",
        picture: Picture::Initials,
        utc_offset: 10,
        night_owl: false,
        chattiness: 0.7,
        hangouts: &[Hangout::Lobby, Hangout::OffTopic, Hangout::Perps],
        voice: Voice::Casual,
    },
    Person {
        username: "notjake",
        picture: Picture::Drawn("notionists"),
        utc_offset: -6,
        night_owl: false,
        chattiness: 1.1,
        hangouts: &[Hangout::Memecoins, Hangout::Lobby, Hangout::OffTopic],
        voice: Voice::Lowercase,
    },
    Person {
        username: "bagholder_bob",
        picture: Picture::Robohash("set2"),
        utc_offset: -4,
        night_owl: true,
        chattiness: 1.3,
        hangouts: &[Hangout::Memecoins, Hangout::Perps, Hangout::Lobby],
        voice: Voice::Casual,
    },
    Person {
        username: "priya_dev",
        picture: Picture::Photo(47),
        utc_offset: 5,
        night_owl: false,
        chattiness: 1.0,
        hangouts: &[Hangout::Ethereum, Hangout::Solana, Hangout::Lobby],
        voice: Voice::Proper,
    },
    Person {
        username: "tomasz_w",
        picture: Picture::Photo(33),
        utc_offset: 1,
        night_owl: false,
        chattiness: 0.6,
        hangouts: &[Hangout::Bitcoin, Hangout::OffTopic],
        voice: Voice::Plain,
    },
    Person {
        username: "yuki_chan",
        picture: Picture::Drawn("lorelei"),
        utc_offset: 9,
        night_owl: false,
        chattiness: 1.2,
        hangouts: &[Hangout::OffTopic, Hangout::Lobby, Hangout::Solana],
        voice: Voice::Lowercase,
    },
    Person {
        username: "dmitri_eth",
        picture: Picture::Initials,
        utc_offset: 3,
        night_owl: false,
        chattiness: 0.8,
        hangouts: &[Hangout::Ethereum, Hangout::Perps],
        voice: Voice::Proper,
    },
    Person {
        username: "carlos_sats",
        picture: Picture::Photo(14),
        utc_offset: -3,
        night_owl: false,
        chattiness: 1.3,
        hangouts: &[Hangout::Bitcoin, Hangout::Lobby, Hangout::Memecoins],
        voice: Voice::Casual,
    },
    Person {
        username: "ade_ok",
        picture: Picture::Drawn("micah"),
        utc_offset: 1,
        night_owl: false,
        chattiness: 1.0,
        hangouts: &[Hangout::Lobby, Hangout::Perps, Hangout::OffTopic],
        voice: Voice::Lowercase,
    },
    Person {
        username: "hana_moon",
        picture: Picture::Photo(44),
        utc_offset: 9,
        night_owl: true,
        chattiness: 1.1,
        hangouts: &[Hangout::Memecoins, Hangout::Solana, Hangout::OffTopic],
        voice: Voice::Casual,
    },
    Person {
        username: "nguyen_v",
        picture: Picture::Drawn("adventurer"),
        utc_offset: 7,
        night_owl: false,
        chattiness: 1.4,
        hangouts: &[Hangout::Perps, Hangout::Solana, Hangout::Lobby],
        voice: Voice::Lowercase,
    },
    Person {
        username: "wagmi_will",
        picture: Picture::Robohash("set1"),
        utc_offset: -5,
        night_owl: false,
        chattiness: 1.7,
        hangouts: &[
            Hangout::Memecoins,
            Hangout::Lobby,
            Hangout::OffTopic,
            Hangout::Perps,
        ],
        voice: Voice::Casual,
    },
    Person {
        username: "elif_t",
        picture: Picture::Photo(25),
        utc_offset: 3,
        night_owl: false,
        chattiness: 0.9,
        hangouts: &[Hangout::Ethereum, Hangout::Lobby, Hangout::OffTopic],
        voice: Voice::Proper,
    },
    Person {
        username: "raj_patel",
        picture: Picture::Initials,
        utc_offset: 5,
        night_owl: false,
        chattiness: 0.5,
        hangouts: &[Hangout::Bitcoin, Hangout::Perps],
        voice: Voice::Plain,
    },
    Person {
        username: "lunarfox",
        picture: Picture::Drawn("big-ears"),
        utc_offset: -7,
        night_owl: true,
        chattiness: 1.0,
        hangouts: &[Hangout::OffTopic, Hangout::Memecoins, Hangout::Solana],
        voice: Voice::Lowercase,
    },
    Person {
        username: "kiwi_degen",
        picture: Picture::Drawn("fun-emoji"),
        utc_offset: 12,
        night_owl: false,
        chattiness: 1.2,
        hangouts: &[Hangout::Perps, Hangout::Memecoins, Hangout::Lobby],
        voice: Voice::Casual,
    },
    Person {
        username: "sofia_r",
        picture: Picture::Photo(9),
        utc_offset: -3,
        night_owl: false,
        chattiness: 1.1,
        hangouts: &[Hangout::Lobby, Hangout::Ethereum, Hangout::OffTopic],
        voice: Voice::Lowercase,
    },
    Person {
        username: "ben_ftw",
        picture: Picture::Drawn("pixel-art"),
        utc_offset: 0,
        night_owl: true,
        chattiness: 1.5,
        hangouts: &[Hangout::Perps, Hangout::Bitcoin],
        voice: Voice::Casual,
    },
    Person {
        username: "aiko_s",
        picture: Picture::Drawn("lorelei"),
        utc_offset: 9,
        night_owl: false,
        chattiness: 0.7,
        hangouts: &[Hangout::Ethereum, Hangout::OffTopic],
        voice: Voice::Lowercase,
    },
    Person {
        username: "gasfee_gary",
        picture: Picture::Robohash("set4"),
        utc_offset: -6,
        night_owl: false,
        chattiness: 0.9,
        hangouts: &[Hangout::Ethereum, Hangout::Lobby],
        voice: Voice::Casual,
    },
    Person {
        username: "malik_j",
        picture: Picture::Photo(60),
        utc_offset: 4,
        night_owl: false,
        chattiness: 1.3,
        hangouts: &[Hangout::Bitcoin, Hangout::Perps, Hangout::Lobby],
        voice: Voice::Plain,
    },
    Person {
        username: "chen_wei",
        picture: Picture::Initials,
        utc_offset: 8,
        night_owl: false,
        chattiness: 1.0,
        hangouts: &[Hangout::Solana, Hangout::Bitcoin, Hangout::Lobby],
        voice: Voice::Proper,
    },
    Person {
        username: "pixelpanda",
        picture: Picture::Drawn("thumbs"),
        utc_offset: 8,
        night_owl: true,
        chattiness: 1.4,
        hangouts: &[Hangout::Memecoins, Hangout::OffTopic, Hangout::Solana],
        voice: Voice::Casual,
    },
    Person {
        username: "ingrid_n",
        picture: Picture::Photo(20),
        utc_offset: 1,
        night_owl: false,
        chattiness: 0.6,
        hangouts: &[Hangout::Bitcoin, Hangout::OffTopic],
        voice: Voice::Proper,
    },
    Person {
        username: "zk_zara",
        picture: Picture::Drawn("open-peeps"),
        utc_offset: 0,
        night_owl: false,
        chattiness: 1.1,
        hangouts: &[Hangout::Ethereum, Hangout::Solana, Hangout::Lobby],
        voice: Voice::Lowercase,
    },
    Person {
        username: "leo_hodl",
        picture: Picture::Photo(52),
        utc_offset: -10,
        night_owl: false,
        chattiness: 0.8,
        hangouts: &[Hangout::Bitcoin, Hangout::Lobby, Hangout::OffTopic],
        voice: Voice::Casual,
    },
    Person {
        username: "mateo_m",
        picture: Picture::Drawn("personas"),
        utc_offset: -6,
        night_owl: false,
        chattiness: 1.2,
        hangouts: &[Hangout::Lobby, Hangout::Memecoins, Hangout::OffTopic],
        voice: Voice::Casual,
    },
    Person {
        username: "anya_k",
        picture: Picture::Photo(41),
        utc_offset: 3,
        night_owl: false,
        chattiness: 1.0,
        hangouts: &[Hangout::Perps, Hangout::Ethereum],
        voice: Voice::Lowercase,
    },
    Person {
        username: "degenhours",
        picture: Picture::Robohash("set1"),
        utc_offset: -5,
        night_owl: true,
        chattiness: 1.8,
        hangouts: &[Hangout::Perps, Hangout::Memecoins, Hangout::Lobby],
        voice: Voice::Casual,
    },
    Person {
        username: "kofi_b",
        picture: Picture::Drawn("adventurer"),
        utc_offset: 0,
        night_owl: false,
        chattiness: 0.9,
        hangouts: &[Hangout::Solana, Hangout::Lobby, Hangout::Bitcoin],
        voice: Voice::Lowercase,
    },
    Person {
        username: "emma_l",
        picture: Picture::Photo(29),
        utc_offset: 11,
        night_owl: false,
        chattiness: 0.7,
        hangouts: &[Hangout::OffTopic, Hangout::Ethereum, Hangout::Lobby],
        voice: Voice::Proper,
    },
    Person {
        username: "tanvir_x",
        picture: Picture::Initials,
        utc_offset: 6,
        night_owl: false,
        chattiness: 1.0,
        hangouts: &[Hangout::Solana, Hangout::Perps, Hangout::Memecoins],
        voice: Voice::Lowercase,
    },
    Person {
        username: "jules_v",
        picture: Picture::Drawn("bottts"),
        utc_offset: 2,
        night_owl: false,
        chattiness: 0.4,
        hangouts: &[Hangout::Bitcoin, Hangout::Ethereum],
        voice: Voice::Plain,
    },
    Person {
        username: "rin_on_chain",
        picture: Picture::Photo(66),
        utc_offset: -4,
        night_owl: false,
        chattiness: 1.3,
        hangouts: &[Hangout::Ethereum, Hangout::Memecoins, Hangout::OffTopic],
        voice: Voice::Casual,
    },
    Person {
        username: "marco_p",
        picture: Picture::Robohash("set2"),
        utc_offset: 1,
        night_owl: false,
        chattiness: 1.0,
        hangouts: &[Hangout::OffTopic, Hangout::Lobby, Hangout::Perps],
        voice: Voice::Lowercase,
    },
    // Only ever advertises (`spam`).
    Person {
        username: "moonpromo",
        picture: Picture::Robohash("set2"),
        utc_offset: 4,
        night_owl: true,
        chattiness: 0.4,
        hangouts: &[Hangout::Lobby],
        voice: Voice::Plain,
    },
];

pub(super) const ROOMS: &[Room] = &[
    Room {
        name: "Lobby",
        hangout: Hangout::Lobby,
        owner: "mira_k",
        busyness: 1.3,
        asset: None,
        topics: &[
            (Topic::Greeting, 4),
            (Topic::Market, 3),
            (Topic::Trading, 1),
            (Topic::Life, 2),
            (Topic::Memes, 1),
        ],
    },
    Room {
        name: "Bitcoin",
        hangout: Hangout::Bitcoin,
        owner: "fernwood",
        busyness: 1.1,
        asset: Some("BTC"),
        topics: &[
            (Topic::Market, 5),
            (Topic::Trading, 3),
            (Topic::Tech, 2),
            (Topic::Greeting, 1),
        ],
    },
    Room {
        name: "Ethereum",
        hangout: Hangout::Ethereum,
        owner: "priya_dev",
        busyness: 0.9,
        asset: Some("ETH"),
        topics: &[
            (Topic::Market, 4),
            (Topic::Tech, 4),
            (Topic::Trading, 2),
            (Topic::Greeting, 1),
        ],
    },
    Room {
        name: "Solana",
        hangout: Hangout::Solana,
        owner: "kaito88",
        busyness: 1.0,
        asset: Some("SOL"),
        topics: &[
            (Topic::Market, 4),
            (Topic::Tech, 3),
            (Topic::Memes, 2),
            (Topic::Trading, 2),
        ],
    },
    Room {
        name: "Perps",
        hangout: Hangout::Perps,
        owner: "lena_trades",
        busyness: 1.2,
        asset: None,
        topics: &[(Topic::Trading, 6), (Topic::Market, 3), (Topic::Memes, 1)],
    },
    Room {
        name: "Memecoins",
        hangout: Hangout::Memecoins,
        owner: "bagholder_bob",
        busyness: 1.0,
        asset: Some("DOGE"),
        topics: &[(Topic::Memes, 6), (Topic::Market, 2), (Topic::Trading, 1)],
    },
    Room {
        name: "Off topic",
        hangout: Hangout::OffTopic,
        owner: "yuki_chan",
        busyness: 0.8,
        asset: None,
        topics: &[(Topic::Life, 7), (Topic::Greeting, 2), (Topic::Memes, 1)],
    },
];

pub(super) const SCRIPTS: &[Script] = &[
    // Greetings.
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "gm"),
            say(1, "gm gm"),
            say(2, "gm, coffee first then charts"),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "gm everyone, what did I miss"),
            say(1, "nothing, {asset} did {asset} things")
                .to(0)
                .react(Reaction::Laugh),
            say(0, "perfect, back to bed then"),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "gn frens"),
            say(1, "gn {0}"),
            say(2, "gn, don't check the chart before sleeping").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "hey all, first time posting here 👋"),
            say(1, "welcome {@0}").to(0),
            say(2, "welcome! don't mind us, we're mostly coping").react(Reaction::Laugh),
            say(0, "lol sounds like home"),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "morning from the other side of the world"),
            say(1, "where you at"),
            say(0, "just woke up, it's raining again"),
            say(2, "rain + coffee + green candles would be ideal").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "gm to everyone except the guy who sold the bottom"),
            say(1, "that was me").to(0).react(Reaction::Laugh),
            say(0, "gm {1} 🫡"),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "back from vacation, did we make it"),
            say(1, "define make it"),
            say(2, "we're still here, that counts").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "gm, how's everyone's week going"),
            say(1, "long. very long"),
            say(2, "pretty good actually, slept 8 hours"),
            say(1, "flex").to(2).react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "yo"),
            say(1, "yo {0}"),
            say(0, "quiet in here today"),
            say(2, "calm before the storm or just a slow day"),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "gn, early shift tomorrow"),
            say(1, "gn ser"),
            say(2, "sleep well, I'll watch your bags").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "good morning chat"),
            say(1, "is it though"),
            say(0, "it is if you don't open the app")
                .to(1)
                .react(Reaction::Laugh),
            say(2, "wise"),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "gm from the train"),
            say(1, "gm, phone trading on the commute again?"),
            say(0, "only watching, I promise"),
            say(1, "sure").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "hey hey, long time no see"),
            say(1, "{@0} you're alive!"),
            say(0, "barely, work has been insane"),
            say(2, "welcome back fren").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "gm wagmi"),
            say(1, "gm"),
            say(2, "gm"),
            say(3, "gm, love the energy today").react(Reaction::Fire),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "just got home, what's the vibe"),
            say(
                1,
                "mixed. half the chat is euphoric, the other half is asleep",
            ),
            say(0, "so normal then").to(1).react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "gn everyone, see you at the open"),
            say(1, "there is no open, it's crypto")
                .to(0)
                .react(Reaction::Laugh),
            say(0, "see you whenever then"),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "morning 🌞"),
            say(1, "morning! made pancakes today"),
            say(2, "ok now I'm hungry").to(1),
        ],
    },
    Script {
        topic: Topic::Greeting,
        lines: &[
            say(0, "gm, anyone else up this early"),
            say(1, "never slept"),
            say(2, "same honestly"),
            say(0, "degens of the night shift unite").react(Reaction::Fire),
        ],
    },
    // Market.
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} {dir} {change} and nobody is talking about it"),
            say(1, "because it's boring at {price}")
                .to(0)
                .react(Reaction::Laugh),
            say(2, "{@0} wake me up above {level}"),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} at {price}, {level} is the line in the sand"),
            say(1, "been rejected there twice already"),
            say(2, "third time's the charm").react(Reaction::Rocket),
            say(1, "or third time it dumps to {floor}")
                .to(2)
                .react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "anyone else bidding {floor}?"),
            say(1, "yeah got a small bid there"),
            say(0, "same, not chasing at {price}"),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} {dir} {change} on the day and the TL is silent"),
            say(1, "TL only talks when it's too late").react(Reaction::Like),
            say(2, "real"),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "daily close above {level} and I'm interested"),
            say(1, "and below {floor}?"),
            say(0, "then I go touch grass for a week")
                .to(1)
                .react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "volume on {asset} today is kinda wild"),
            say(1, "wild how"),
            say(0, "like 2x the weekly average"),
            say(2, "someone knows something 👀").react(Reaction::Eyes),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "what are we thinking for {asset} this week"),
            say(
                1,
                "range between {floor} and {level} until something breaks",
            ),
            say(2, "agree, nothing to do in the middle").react(Reaction::Like),
            say(3, "boring but probably right"),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} just wicked hard"),
            say(1, "saw it, liquidation hunt"),
            say(2, "classic weekend move"),
            say(0, "back to {price} like nothing happened"),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "is it just me or does {asset} feel heavy here"),
            say(1, "feels like it wants {floor}"),
            say(2, "felt heavy at the last low too and it ripped").to(1),
            say(0, "fair point"),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} {change} today, I'll take it"),
            say(1, "zoom out though"),
            say(0, "no thank you").to(1).react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "funding on {asset} getting spicy"),
            say(1, "crowded trade?"),
            say(0, "very, everyone's leaning the same way"),
            say(2, "so the other way it is").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(
                0,
                "{asset} {dir} {change}, did anything happen or is it just vibes",
            ),
            say(1, "vibes"),
            say(2, "there's always a reason after the fact").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{level} has been resistance for ages"),
            say(1, "the more it gets tested the weaker it gets"),
            say(2, "that's what they said last month too"),
            say(1, "and last month I was early, not wrong")
                .to(2)
                .react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(
                0,
                "{asset} ranging between {floor} and {level} for days now",
            ),
            say(1, "chop city"),
            say(2, "good time to not trade honestly").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "weekly candle on {asset} looking interesting"),
            say(1, "interesting good or interesting bad"),
            say(0, "yes").to(1).react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} {price}. thoughts?"),
            say(1, "no thoughts, just vibes"),
            say(2, "watching {level}, that's it"),
            say(3, "same, {level} or nothing").to(2),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "I swear {asset} moves the second I close the app"),
            say(1, "it's watching you").react(Reaction::Laugh),
            say(2, "just keep the app closed then, problem solved"),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "big bids stacked around {floor} on the book"),
            say(1, "spoof probably"),
            say(0, "maybe, they've been there a few hours"),
            say(2, "👀").react(Reaction::Eyes),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "the {asset} chart looks like a staircase"),
            say(1, "up or down staircase"),
            say(0, "depends which way you hold your phone").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} {dir} {change} while everything else is flat"),
            say(1, "interesting divergence").react(Reaction::Eyes),
            say(2, "rotation season maybe"),
            say(0, "or someone fat fingered").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "sentiment is so bad right now"),
            say(1, "usually a good sign"),
            say(2, "usually"),
            say(1, "I said usually").to(2).react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} back at {price}, same place it was a week ago"),
            say(1, "so we did nothing for a week"),
            say(2, "lots of emotions for nothing").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "if {asset} loses {floor} it gets ugly"),
            say(1, "how ugly"),
            say(0, "not much support for a while below tbh"),
            say(2, "don't say that out loud").react(Reaction::Sad),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} reclaims {level} and we party"),
            say(1, "🎉 ready"),
            say(2, "I'll bring the cope if it fails").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "who's still holding {asset}"),
            say(1, "me"),
            say(2, "me, unfortunately"),
            say(3, "me, fortunately").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(
                0,
                "{asset} {dir} {change} and my portfolio is still somehow red",
            ),
            say(1, "skill").to(0).react(Reaction::Laugh),
            say(0, "thanks I practiced"),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "anyone have levels for {asset}"),
            say(1, "{floor} support, {level} resistance, the rest is noise"),
            say(0, "appreciate it").to(1),
            say(2, "good levels, saving those").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} moving and I'm at the gym"),
            say(1, "best place to be honestly, can't fomo"),
            say(0, "I'm fomoing between sets").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} {change} in 24h, just checked"),
            say(1, "how's it looking on the 4h"),
            say(0, "messy, lots of wicks"),
            say(1, "then I'm out until it cleans up"),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "open interest on {asset} climbing again"),
            say(1, "leverage is back, someone's getting squeezed"),
            say(2, "hope it's not me this time").react(Reaction::Sad),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "the {asset} bears are confident today"),
            say(1, "the bulls were confident yesterday"),
            say(2, "everyone is confident until {level} or {floor}").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} squeezing tighter and tighter on the daily"),
            say(1, "big move incoming"),
            say(2, "you said that last week"),
            say(1, "and I'll say it next week until I'm right")
                .to(2)
                .react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "remember when {asset} at {price} felt impossible"),
            say(1, "and now it feels normal"),
            say(2, "markets are weird man"),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} at {price} feels like a decent entry"),
            say(1, "for a swing maybe, not for a hold"),
            say(2, "what's your invalidation"),
            say(0, "below {floor}, simple").to(2),
            say(2, "clean").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "chart crime in progress on {asset}"),
            say(1, "what happened"),
            say(0, "{change} in a straight line, no pullback"),
            say(2, "someone call the chart police").react(Reaction::Laugh),
            say(3, "they're positioned too"),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} {dir} {change}, what's the play"),
            say(1, "there's no play, just wait"),
            say(0, "waiting is so hard"),
            say(2, "that's why it works").to(2).react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{floor} held again on {asset}"),
            say(1, "buyers really like that level"),
            say(2, "until they don't"),
            say(3, "ngl it's getting tested a lot").react(Reaction::Eyes),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "price is at {price}, the chat is at maximum confidence"),
            say(1, "contrarian alarm going off").react(Reaction::Eyes),
            say(0, "lol same"),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} hourly looks like an EKG"),
            say(1, "is the patient alive"),
            say(0, "barely").to(1).react(Reaction::Laugh),
            say(2, "flatlining around {price} for hours"),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} breaks {level} and I'm adding, simple as that"),
            say(1, "and if it fakes out"),
            say(0, "then I cut it, no ego"),
            say(2, "no ego trading, respect").react(Reaction::Fire),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "{asset} {dir} {change} since I last checked"),
            say(1, "and when was that"),
            say(0, "4 minutes ago").react(Reaction::Laugh),
            say(2, "get help ser").to(2),
        ],
    },
    Script {
        topic: Topic::Market,
        lines: &[
            say(0, "anyone else think {asset} is underrated at {price}"),
            say(1, "everyone thinks their bags are underrated"),
            say(0, "fair, but mine actually are").react(Reaction::Laugh),
        ],
    },
    // Trading.
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "longed {asset} at {price}, stop below {floor}"),
            say(1, "size?"),
            say(0, "small, I learned my lesson last month"),
            say(2, "growth").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "got liquidated on {asset} by like 10 dollars"),
            say(1, "the classic wick"),
            say(0, "right to the exact level and back").react(Reaction::Sad),
            say(2, "been there, sorry ser"),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "how much leverage are you all running"),
            say(1, "3x max"),
            say(2, "2x and I still sweat"),
            say(3, "50x").react(Reaction::Wow),
            say(1, "{@3} why").to(3).react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "closed my {asset} short for a small win"),
            say(1, "nice, green is green").react(Reaction::Like),
            say(0, "tiny green but I'll take it"),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "shorting {asset} into {level}"),
            say(1, "brave"),
            say(0, "tight stop just above"),
            say(2, "good luck, report back"),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "funding is eating my position alive"),
            say(1, "how long you been holding"),
            say(0, "a week"),
            say(1, "yeah that adds up fast on perps").to(2),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "took profit at {price}"),
            say(1, "too early?"),
            say(0, "never too early to take profit").react(Reaction::Like),
            say(2, "famous last words"),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "laddering bids from {floor} down, no rush"),
            say(1, "smart, don't chase"),
            say(2, "what if it never comes back"),
            say(0, "then I'm fine not being in it")
                .to(2)
                .react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "I keep moving my stop and it keeps hitting it"),
            say(1, "stop moving the stop"),
            say(0, "...yeah").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "anyone trading the {asset} breakout"),
            say(1, "waiting for a retest of {level}"),
            say(2, "retests are for people who already got in"),
            say(1, "fine, I'll stay patient").to(2),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(
                0,
                "my rule: if I'm checking the chart every 5 min my size is too big",
            ),
            say(1, "this is actually good advice").react(Reaction::Like),
            say(2, "I'm checking every 30 seconds"),
            say(0, "{@2} cut it in half").to(2).react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "went long, it went down. went short, it went up"),
            say(1, "inverse you strategy is printing").react(Reaction::Laugh),
            say(0, "glad someone's making money"),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "journaling my trades this month"),
            say(1, "how's it going"),
            say(0, "turns out I trade badly after midnight"),
            say(2, "most of us do").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "opened a hedge on {asset}"),
            say(1, "long spot short perp?"),
            say(0, "yeah just to sleep better"),
            say(1, "respect").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "funding negative on {asset}, shorts paying longs"),
            say(1, "getting paid to wait is nice"),
            say(2, "until it dumps another leg")
                .to(1)
                .react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "rekt"),
            say(1, "how bad"),
            say(0, "bad enough to go for a walk").react(Reaction::Sad),
            say(2, "walks are good, come back tomorrow").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "risk 1% per trade, that's it"),
            say(1, "boring"),
            say(0, "boring is how I'm still here")
                .to(1)
                .react(Reaction::Fire),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "{asset} short squeeze incoming?"),
            say(1, "open interest is high and funding is negative"),
            say(2, "spicy setup").react(Reaction::Eyes),
            say(0, "I'm not touching it either way lol"),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "set alerts at {floor} and {level}, going to sleep"),
            say(1, "best trade setup there is"),
            say(0, "alerts > staring").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "partial tp on {asset}, rest runs with stop at entry"),
            say(1, "free trade now"),
            say(0, "exactly, worst case break even").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "revenge traded after a loss again"),
            say(1, "and?"),
            say(0, "two losses now").react(Reaction::Sad),
            say(2, "take the rest of the day off fr"),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "what's everyone's take on market vs limit orders"),
            say(1, "limit always, fees add up"),
            say(2, "market when it's breaking out, no time to wait"),
            say(1, "fair, depends on the setup").to(2),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "just realized I had cross margin on everything"),
            say(1, "uh oh").react(Reaction::Wow),
            say(0, "one bad trade from disaster"),
            say(2, "switch to isolated asap ser"),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "scalping {asset} around {price} this morning"),
            say(1, "how's it going"),
            say(0, "+3 -2 +1, so basically fees"),
            say(1, "the exchange thanks you")
                .to(2)
                .react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "my long is up, should I add"),
            say(1, "what was the plan before you entered"),
            say(0, "there was no plan"),
            say(1, "then make one now lol").to(2).react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "stopped out at {floor} then it ripped"),
            say(1, "pain").react(Reaction::Sad),
            say(2, "stop was in the obvious spot"),
            say(0, "lesson learned, again").to(2),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "closing everything before the weekend"),
            say(1, "weekend liquidity is thin, makes sense"),
            say(2, "I trade weekends for the chaos").react(Reaction::Fire),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "short {asset} if it loses {floor}"),
            say(1, "and if it holds?"),
            say(0, "then I do nothing, which is also a position")
                .to(1)
                .react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "who's long here"),
            say(1, "me, small"),
            say(2, "flat, waiting"),
            say(3, "short and sweating").react(Reaction::Laugh),
            say(0, "a balanced chat, love to see it"),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(0, "first green week in a month"),
            say(1, "lets go").react(Reaction::Rocket),
            say(0, "traded less and made more, funny how that works"),
        ],
    },
    Script {
        topic: Topic::Trading,
        lines: &[
            say(
                0,
                "{asset} at {price}, longs or shorts getting trapped here?",
            ),
            say(1, "longs if it loses {floor}"),
            say(2, "shorts if it pushes through {level}"),
            say(0, "so everyone, got it").react(Reaction::Laugh),
        ],
    },
    // Tech.
    Script {
        topic: Topic::Tech,
        lines: &[
            say(
                0,
                "gas is actually low right now if anyone needs to move stuff",
            ),
            say(1, "perfect timing, been waiting to claim"),
            say(2, "thanks for the heads up").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "which wallet are you all using these days"),
            say(1, "hardware for the bags, hot wallet for degen stuff"),
            say(2, "same, never mix them").to(1),
            say(3, "one wallet for everything like a madman").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "my RPC keeps timing out"),
            say(1, "switch providers, the public one is overloaded"),
            say(0, "that worked, thanks").to(1),
            say(2, "noting that for later"),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "anyone bridging today? how long is it taking"),
            say(1, "took me like 10 minutes"),
            say(2, "mine was stuck for an hour then went through"),
            say(0, "ok patience it is"),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "the {asset} upgrade is next week right"),
            say(1, "supposed to be, testnet went fine"),
            say(2, "priced in or not priced in"),
            say(1, "nothing is ever priced in").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "revoke your old approvals btw"),
            say(1, "just did, had like 40 of them"),
            say(0, "jeez").to(1).react(Reaction::Wow),
            say(2, "good reminder"),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "airdrop checker is live for that protocol"),
            say(1, "got anything?"),
            say(0, "enough for a pizza").react(Reaction::Laugh),
            say(2, "better than nothing 🍕"),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "staking rewards look lower this month"),
            say(1, "more stake coming in, rewards get split"),
            say(0, "makes sense"),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "tx failed but still charged me fees"),
            say(1, "welcome to onchain").react(Reaction::Laugh),
            say(2, "check the slippage settings, probably too tight"),
            say(0, "yep that was it").to(2),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "anyone running a node for {asset}"),
            say(1, "I do, it's not that bad"),
            say(0, "hardware requirements?"),
            say(1, "decent ssd and patience mostly").to(2),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "seed phrase on paper in a safe, that's the move"),
            say(1, "metal plate if you're fancy"),
            say(2, "never in a screenshot please").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "fees on {asset} spiked earlier"),
            say(1, "some mint probably"),
            say(2, "or everyone panic moving at once"),
            say(0, "back to normal now at least"),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "is the explorer down for anyone else"),
            say(1, "loading forever here too"),
            say(2, "use the backup one"),
            say(0, "works, ty").to(2),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "l2 fees are basically nothing now"),
            say(1, "which is why everyone farms on them"),
            say(2, "cheap fees, expensive mistakes").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "anyone try the new wallet update"),
            say(1, "yeah ui is cleaner"),
            say(2, "they moved the swap button, I hate change").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "how do people find airdrops early"),
            say(1, "use new protocols a lot, mostly luck honestly"),
            say(2, "and stay away from fake claim sites").react(Reaction::Like),
            say(0, "good tip").to(2),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "staking or lending, what's the move for idle {asset}"),
            say(1, "staking if you want simple"),
            say(2, "lending has more risk than people think").react(Reaction::Like),
            say(0, "staking it is"),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "the testnet faucet is dry again"),
            say(1, "always is"),
            say(2, "ask in the dev chat, someone usually sends some"),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "just found out you can batch transactions in my wallet"),
            say(1, "game changer for fees"),
            say(0, "wish I knew this a year ago").react(Reaction::Sad),
        ],
    },
    Script {
        topic: Topic::Tech,
        lines: &[
            say(0, "did the chain stall for a bit earlier?").react(Reaction::Eyes),
            say(1, "just a slow block or two"),
            say(2, "validators were upgrading"),
            say(0, "ah ok, thought something broke"),
        ],
    },
    // Memes.
    Script {
        topic: Topic::Memes,
        lines: &[
            say(0, "new memecoin just launched with a frog logo"),
            say(1, "another frog?"),
            say(0, "this one has a hat").to(1).react(Reaction::Laugh),
            say(2, "bullish on hats"),
        ],
    },
    Script {
        topic: Topic::Memes,
        lines: &[
            say(0, "my portfolio is 80% memes and 20% regret"),
            say(1, "diversified").react(Reaction::Laugh),
            say(2, "same allocation here"),
        ],
    },
    Script {
        topic: Topic::Memes,
        lines: &[
            say(0, "bought the top again"),
            say(1, "sir this is the third time this month"),
            say(0, "consistency is key").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Memes,
        lines: &[
            say(0, "devs doing something?"),
            say(1, "devs are asleep"),
            say(2, "we are the devs now").react(Reaction::Fire),
        ],
    },
    Script {
        topic: Topic::Memes,
        lines: &[
            say(0, "{asset} to the moon 🚀").react(Reaction::Rocket),
            say(1, "which moon"),
            say(0, "any moon is fine").to(1),
        ],
    },
    Script {
        topic: Topic::Memes,
        lines: &[
            say(0, "just told my mom I'm a trader"),
            say(1, "what did she say"),
            say(0, "asked me to get a real job").react(Reaction::Laugh),
            say(2, "moms always know"),
        ],
    },
    Script {
        topic: Topic::Memes,
        lines: &[
            say(0, "this dog coin has a better community than most L1s"),
            say(1, "the community is 4 guys and a bot"),
            say(0, "and the bot is the most active").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Memes,
        lines: &[
            say(0, "wagmi"),
            say(1, "wagmi"),
            say(2, "some of us gmi").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Memes,
        lines: &[
            say(0, "sold my memecoin for a 2x"),
            say(1, "nice"),
            say(0, "it did 20x after").react(Reaction::Sad),
            say(2, "pain, but profit is profit").to(2),
        ],
    },
    Script {
        topic: Topic::Memes,
        lines: &[
            say(0, "the cat coins are coming for the dog coins"),
            say(1, "cat season 🐱"),
            say(2, "I'm a dog person but I'll hold a cat for the memes").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Memes,
        lines: &[
            say(0, "chart looks like a cliff jump"),
            say(1, "memecoin chart experience").react(Reaction::Laugh),
            say(2, "one green candle and three months of red"),
        ],
    },
    Script {
        topic: Topic::Memes,
        lines: &[
            say(0, "ape first, research later"),
            say(1, "research never"),
            say(0, "exactly").to(1).react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Memes,
        lines: &[
            say(0, "if you're not up only, you're up sometimes"),
            say(1, "profound"),
            say(2, "framing this").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Memes,
        lines: &[
            say(
                0,
                "new meme just dropped, the ticker is the dev's cat's name",
            ),
            say(1, "say less"),
            say(2, "aped 20 bucks for the culture").react(Reaction::Rocket),
            say(0, "respect").to(2),
        ],
    },
    // Life.
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "what's everyone eating tonight"),
            say(1, "ramen"),
            say(2, "leftovers again"),
            say(0, "ramen sounds perfect actually").to(1),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "anyone watching Frieren"),
            say(1, "yes, best anime in years").react(Reaction::Fire),
            say(2, "I'm on episode 10, no spoilers"),
            say(1, "{@2} you're in for a treat").to(2),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "third coffee of the day"),
            say(1, "only third?"),
            say(0, "it's 10am").to(1).react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "leg day done, can't feel anything"),
            say(1, "respect"),
            say(2, "skipped gym again, too busy staring at charts").react(Reaction::Sad),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "anyone playing anything good"),
            say(1, "Elden Ring again, can't stop"),
            say(2, "Stardew, it's calming"),
            say(0, "Stardew is so good for stress")
                .to(2)
                .react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "it's snowing here"),
            say(1, "it's 35 degrees here, trade?"),
            say(0, "deal").to(1).react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "did anyone watch the game last night"),
            say(1, "what a finish"),
            say(2, "the ref was blind"),
            say(1, "refs are always blind when your team loses")
                .to(2)
                .react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "what's on your playlist today"),
            say(1, "lofi as always"),
            say(2, "old school hip hop"),
            say(3, "synthwave for focus").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "Monday meetings should be illegal"),
            say(1, "agreed").react(Reaction::Like),
            say(2, "today's could have been an email"),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "couldn't sleep, too many thoughts"),
            say(1, "try putting the phone down an hour before bed"),
            say(0, "but then how do I check the charts").react(Reaction::Laugh),
            say(1, "that's the point").to(2),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "One Piece or Naruto"),
            say(1, "One Piece no question"),
            say(2, "Naruto for nostalgia"),
            say(3, "Hunter x Hunter, fight me").react(Reaction::Fire),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "made homemade pizza today"),
            say(1, "pics or it didn't happen"),
            say(0, "already ate it").to(1).react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(
                0,
                "my cat walked across the keyboard and almost placed an order",
            ),
            say(1, "cat trader"),
            say(2, "probably better than most of us").react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "going hiking this weekend, no phone"),
            say(1, "brave"),
            say(2, "touch grass king").react(Reaction::Fire),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "what are you all reading"),
            say(1, "a sci fi book, Project Hail Mary"),
            say(0, "heard it's great"),
            say(1, "it is, highly recommend").react(Reaction::Like),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "rainy day, perfect for staying in"),
            say(1, "tea and a movie"),
            say(2, "or tea and charts lol"),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "finally finished Attack on Titan"),
            say(1, "how did you feel about the ending"),
            say(0, "conflicted"),
            say(2, "that's the correct answer")
                .to(2)
                .react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "new job starts tomorrow"),
            say(1, "congrats!").react(Reaction::Like),
            say(2, "good luck fren"),
            say(0, "thanks, nervous but excited"),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "is it too late for a coffee"),
            say(1, "it's never too late"),
            say(2, "it's 11pm"),
            say(1, "decaf then").to(2).react(Reaction::Laugh),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "weekend plans?"),
            say(1, "football and sleep"),
            say(2, "family dinner"),
            say(3, "staring at charts, sadly").react(Reaction::Sad),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "anyone else's internet terrible today"),
            say(1, "mine keeps dropping"),
            say(0, "router restart number 4"),
            say(2, "have you tried turning it off and on again").react(Reaction::Laugh),
            say(0, "{@2} that's literally what I'm doing").to(3),
        ],
    },
    Script {
        topic: Topic::Life,
        lines: &[
            say(0, "started learning to cook properly"),
            say(1, "what did you make"),
            say(0, "pasta that didn't stick to the pan"),
            say(1, "huge win").react(Reaction::Fire),
        ],
    },
];

pub(super) const SINGLES: &[Single] = &[
    // Greetings.
    Single {
        topic: Topic::Greeting,
        text: "gm gm",
    },
    Single {
        topic: Topic::Greeting,
        text: "gm",
    },
    Single {
        topic: Topic::Greeting,
        text: "gm chat",
    },
    Single {
        topic: Topic::Greeting,
        text: "gn all",
    },
    Single {
        topic: Topic::Greeting,
        text: "gn, don't do anything stupid while I sleep",
    },
    Single {
        topic: Topic::Greeting,
        text: "morning everyone",
    },
    Single {
        topic: Topic::Greeting,
        text: "hey all",
    },
    Single {
        topic: Topic::Greeting,
        text: "yo",
    },
    Single {
        topic: Topic::Greeting,
        text: "back, what did I miss",
    },
    Single {
        topic: Topic::Greeting,
        text: "gm, coffee in hand",
    },
    Single {
        topic: Topic::Greeting,
        text: "evening chat",
    },
    Single {
        topic: Topic::Greeting,
        text: "hello from the airport",
    },
    Single {
        topic: Topic::Greeting,
        text: "gm frens ☕",
    },
    Single {
        topic: Topic::Greeting,
        text: "gn ser",
    },
    Single {
        topic: Topic::Greeting,
        text: "lunch break, checking in",
    },
    Single {
        topic: Topic::Greeting,
        text: "anyone around",
    },
    Single {
        topic: Topic::Greeting,
        text: "gm, let's have a good one",
    },
    Single {
        topic: Topic::Greeting,
        text: "off to bed, gn",
    },
    // Market.
    Single {
        topic: Topic::Market,
        text: "{asset} chopping around {price} all day",
    },
    Single {
        topic: Topic::Market,
        text: "{asset} {dir} {change}, interesting",
    },
    Single {
        topic: Topic::Market,
        text: "{level} is the level to watch on {asset}",
    },
    Single {
        topic: Topic::Market,
        text: "anyone else watching {floor} on {asset}",
    },
    Single {
        topic: Topic::Market,
        text: "{asset} at {price} again lol",
    },
    Single {
        topic: Topic::Market,
        text: "{asset} volume picking up",
    },
    Single {
        topic: Topic::Market,
        text: "this {asset} range is putting me to sleep",
    },
    Single {
        topic: Topic::Market,
        text: "{asset} {change} on the day, could be worse",
    },
    Single {
        topic: Topic::Market,
        text: "daily close matters more than this intraday noise",
    },
    Single {
        topic: Topic::Market,
        text: "{asset} needs to reclaim {level} before I care",
    },
    Single {
        topic: Topic::Market,
        text: "if {floor} goes I'm out of ideas",
    },
    Single {
        topic: Topic::Market,
        text: "{asset} looking strong ngl",
    },
    Single {
        topic: Topic::Market,
        text: "{asset} looking weak ngl",
    },
    Single {
        topic: Topic::Market,
        text: "funding is neutral, nobody knows anything",
    },
    Single {
        topic: Topic::Market,
        text: "the chart says nothing today, so I'm saying nothing",
    },
    Single {
        topic: Topic::Market,
        text: "{asset} {dir} {change}, the TL will have opinions",
    },
    Single {
        topic: Topic::Market,
        text: "bids at {floor}, asks at {level}, patience in between",
    },
    Single {
        topic: Topic::Market,
        text: "{asset} at {price} and I'm still undecided",
    },
    Single {
        topic: Topic::Market,
        text: "weekly close is going to be spicy",
    },
    Single {
        topic: Topic::Market,
        text: "sentiment is very one sided right now",
    },
    Single {
        topic: Topic::Market,
        text: "{asset} printed a nice wick there",
    },
    Single {
        topic: Topic::Market,
        text: "someone just market bought a lot of {asset}",
    },
    Single {
        topic: Topic::Market,
        text: "someone just market sold a lot of {asset}",
    },
    Single {
        topic: Topic::Market,
        text: "{asset} is either about to break out or break down, take your pick",
    },
    Single {
        topic: Topic::Market,
        text: "nothing moves until {level} breaks",
    },
    Single {
        topic: Topic::Market,
        text: "{asset} holding {floor} so far 👀",
    },
    Single {
        topic: Topic::Market,
        text: "low volume pump, not trusting it",
    },
    Single {
        topic: Topic::Market,
        text: "low volume dump, not trusting that either",
    },
    Single {
        topic: Topic::Market,
        text: "the 4h on {asset} is a mess",
    },
    Single {
        topic: Topic::Market,
        text: "{asset} hasn't been this quiet in a while",
    },
    // Trading.
    Single {
        topic: Topic::Trading,
        text: "longed a little at {price}",
    },
    Single {
        topic: Topic::Trading,
        text: "small short on {asset} with a tight stop",
    },
    Single {
        topic: Topic::Trading,
        text: "stopped out again lol",
    },
    Single {
        topic: Topic::Trading,
        text: "took some profit, feels good",
    },
    Single {
        topic: Topic::Trading,
        text: "closed everything, sitting in stables",
    },
    Single {
        topic: Topic::Trading,
        text: "leverage is a hell of a drug",
    },
    Single {
        topic: Topic::Trading,
        text: "set my alerts, now I wait",
    },
    Single {
        topic: Topic::Trading,
        text: "no trades today, nothing looks clean",
    },
    Single {
        topic: Topic::Trading,
        text: "risk management > being right",
    },
    Single {
        topic: Topic::Trading,
        text: "moved stop to break even",
    },
    Single {
        topic: Topic::Trading,
        text: "funding is too high to hold this long",
    },
    Single {
        topic: Topic::Trading,
        text: "got wicked out by a few dollars, classic",
    },
    Single {
        topic: Topic::Trading,
        text: "scaling in slowly, no rush",
    },
    Single {
        topic: Topic::Trading,
        text: "one good trade a week is plenty",
    },
    Single {
        topic: Topic::Trading,
        text: "if you're not sure, size down",
    },
    Single {
        topic: Topic::Trading,
        text: "liquidation map looks crowded above {level}",
    },
    Single {
        topic: Topic::Trading,
        text: "liquidation map looks crowded below {floor}",
    },
    Single {
        topic: Topic::Trading,
        text: "tp at {level}, stop under {floor}",
    },
    Single {
        topic: Topic::Trading,
        text: "stop trading when tilted, note to self",
    },
    Single {
        topic: Topic::Trading,
        text: "paper hands today, but green paper hands",
    },
    Single {
        topic: Topic::Trading,
        text: "flipped short to long and I already regret it",
    },
    Single {
        topic: Topic::Trading,
        text: "my best trades are the ones I didn't take",
    },
    // Tech.
    Single {
        topic: Topic::Tech,
        text: "gas is cheap right now if you need to do anything",
    },
    Single {
        topic: Topic::Tech,
        text: "revoke old approvals, it takes 2 minutes",
    },
    Single {
        topic: Topic::Tech,
        text: "bridge took forever today",
    },
    Single {
        topic: Topic::Tech,
        text: "RPC is lagging again",
    },
    Single {
        topic: Topic::Tech,
        text: "the explorer is so slow today",
    },
    Single {
        topic: Topic::Tech,
        text: "never share your seed phrase, nobody legit will ever ask for it",
    },
    Single {
        topic: Topic::Tech,
        text: "hardware wallet arrived, finally",
    },
    Single {
        topic: Topic::Tech,
        text: "airdrop season feels never ending",
    },
    Single {
        topic: Topic::Tech,
        text: "testnet is acting up again",
    },
    Single {
        topic: Topic::Tech,
        text: "validator set keeps growing, nice to see",
    },
    Single {
        topic: Topic::Tech,
        text: "tx stuck pending for 10 minutes now",
    },
    Single {
        topic: Topic::Tech,
        text: "{asset} upgrade went smooth, nice",
    },
    Single {
        topic: Topic::Tech,
        text: "fees on {asset} are fine today",
    },
    Single {
        topic: Topic::Tech,
        text: "wallet extension updated and logged me out, cool",
    },
    Single {
        topic: Topic::Tech,
        text: "double check the contract address before swapping, always",
    },
    // Memes.
    Single {
        topic: Topic::Memes,
        text: "wagmi",
    },
    Single {
        topic: Topic::Memes,
        text: "ngmi",
    },
    Single {
        topic: Topic::Memes,
        text: "bought the dip, it kept dipping",
    },
    Single {
        topic: Topic::Memes,
        text: "frog season when",
    },
    Single {
        topic: Topic::Memes,
        text: "another dog coin, another dream",
    },
    Single {
        topic: Topic::Memes,
        text: "devs please do something",
    },
    Single {
        topic: Topic::Memes,
        text: "{asset} to the moon 🚀",
    },
    Single {
        topic: Topic::Memes,
        text: "my bags are heavy but my heart is light",
    },
    Single {
        topic: Topic::Memes,
        text: "I'm not a degen, I'm an early adopter",
    },
    Single {
        topic: Topic::Memes,
        text: "sir this is a casino",
    },
    Single {
        topic: Topic::Memes,
        text: "hope is not a strategy but it's all I have",
    },
    Single {
        topic: Topic::Memes,
        text: "buy high sell low, the classic",
    },
    Single {
        topic: Topic::Memes,
        text: "touch grass, then check the chart again",
    },
    // Life.
    Single {
        topic: Topic::Life,
        text: "making coffee, anyone want some ☕",
    },
    Single {
        topic: Topic::Life,
        text: "the gym was packed today",
    },
    Single {
        topic: Topic::Life,
        text: "anyone watching anything good",
    },
    Single {
        topic: Topic::Life,
        text: "finally some sun today",
    },
    Single {
        topic: Topic::Life,
        text: "pizza night",
    },
    Single {
        topic: Topic::Life,
        text: "just finished a 5k, dying",
    },
    Single {
        topic: Topic::Life,
        text: "work is dragging today",
    },
    Single {
        topic: Topic::Life,
        text: "rewatching Cowboy Bebop, still a masterpiece",
    },
    Single {
        topic: Topic::Life,
        text: "need a nap",
    },
    Single {
        topic: Topic::Life,
        text: "rain all day here",
    },
    Single {
        topic: Topic::Life,
        text: "cooking curry tonight",
    },
    Single {
        topic: Topic::Life,
        text: "my team lost again, not talking about it",
    },
    Single {
        topic: Topic::Life,
        text: "Jujutsu Kaisen is too good",
    },
    Single {
        topic: Topic::Life,
        text: "playing some Mario Kart to unwind",
    },
    Single {
        topic: Topic::Life,
        text: "that football match last night was wild",
    },
    Single {
        topic: Topic::Life,
        text: "slept 4 hours, send help",
    },
    Single {
        topic: Topic::Life,
        text: "new keyboard arrived, typing feels amazing",
    },
];

pub(super) const GREETING_REPLIES: &[&str] = &[
    "gm {name}",
    "yo {name} welcome",
    "hey {name} 👋",
    "welcome {name}",
    "gm {name}, how's it going",
    "hey {name}!",
    "yo {name}",
    "welcome in {name}",
    "gm gm {name}",
    "hey {name}, good to see you",
    "sup {name}",
    "hi {name}",
    "{name} welcome, grab a seat",
    "evening {name}",
    "hey {name}, you picked a good day",
    "welcome {name}, don't mind the chaos",
    "gm {name} ☕",
    "yo {name}, what's good",
];

pub(super) const QUESTION_REPLIES: &[&str] = &[
    "depends on your timeframe tbh",
    "no idea ser",
    "check the funding first",
    "honestly I'd wait for the daily close",
    "good question, I've been wondering the same",
    "not sure, but I wouldn't rush it",
    "I'd zoom out before deciding",
    "depends how much risk you're ok with",
    "ask me again after the weekly close",
    "the chart doesn't know either lol",
    "maybe, but don't bet the farm on it",
    "I'd size small and see",
    "no clue, I just hold",
    "hmm hard to say",
    "I think so, but I've been wrong a lot",
    "look at volume, it usually tells you",
    "personally I'd wait",
    "I'd want to see a retest first",
    "short answer yes, long answer it depends",
    "nobody knows, that's the fun part",
    "same question here",
    "check the docs, they explain it well",
    "asked the same thing last week, still unsure",
    "try it with a small amount first",
    "not sure tbh, what do you think",
];

pub(super) const MENTION_REPLIES: &[&str] = &[
    "whats up {name}",
    "{name} yeah?",
    "sorry was afk, what's up",
    "hey {name}",
    "{name} here",
    "yo {name}, what's good",
    "{name} hmm?",
    "sup {name}",
    "just saw this {name}",
    "{name} what's up",
    "on the phone, give me a sec {name}",
    "{name} you rang?",
    "here, what's up",
    "{name} lol what",
    "back now {name}, what did I miss",
    "oh hey {name}",
    "{name} talk to me",
];

pub(super) const ACKS: &[&str] = &[
    "fair",
    "real",
    "lol",
    "true",
    "this",
    "based",
    "ngl yeah",
    "facts",
    "hmm",
    "big if true",
    "same",
    "agreed",
    "lmao",
    "fr",
    "100%",
    "good point",
    "makes sense",
    "interesting",
    "valid",
    "no way",
    "wild",
    "haha",
    "yep",
    "true true",
    "noted",
    "can't argue with that",
    "respect",
    "oof",
    "bullish",
    "fair enough",
    "say less",
    "I see it",
];

pub(super) const ASSET_REPLIES: &[&str] = &[
    "{asset} looks heavy under {level} tbh",
    "{asset} {dir} {change} today, still holding mine",
    "{asset} at {price}, not bad",
    "watching {floor} on {asset}",
    "{asset} needs {level} to get exciting",
    "been eyeing {asset} too",
    "{asset} holding up better than I thought",
    "{asset} {change} on the day, could be worse",
    "I'd want {asset} above {level} first",
    "{asset} at {price}? I'd wait",
    "bid {asset} at {floor} if it gets there",
    "{asset} chart looks clean on the daily",
    "{asset} has been chopping for days",
    "{asset} gang",
    "got a small {asset} bag",
    "{asset} funding looks normal",
    "{asset} {dir} {change}, the TL is going to be loud",
    "{level} is the {asset} level that matters",
    "{asset} under {floor} would be ugly",
    "{asset} at {price} is fine by me",
    "still early on {asset} imo",
    "{asset} always moves when I'm not looking",
    "sold my {asset} too early last time, not again",
];
