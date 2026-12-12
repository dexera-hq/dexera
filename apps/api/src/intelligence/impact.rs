//! Market impact: which tracked markets an item may influence, which way, how much, over what
//! horizon and how sure the model is, with the words that led there. This is context, never a
//! trading signal: nothing reads it to place, size or allow an order. `ImpactModel` is the seam
//! a later model plugs into; `LexiconImpact` is the first, deterministic one.
//!
//! Two channels. A market named in the item (`Mention`) takes its direction from the tone of the
//! headline, then the body. Markets that are not named move only through two explained rules:
//! monetary policy language moves the risk assets and gold, and conflict language moves risk
//! assets one way and gold the other (`MacroRole`). Confidence is capped well below certainty,
//! because matching words is not understanding.

use std::sync::OnceLock;

use super::{
    EvidencePlace, ImpactChannel, ImpactDirection, ImpactEvidence, ImpactHorizon, ImpactStrength,
    MarketImpact, NewsCategory,
    classify::Classification,
    lexicon::{MacroRole, TONE_TERMS, TRACKED, Tone},
    text::{Hit, Matcher, Place, Words},
};
use crate::market::InstrumentId;

/// Markets one item may influence, at most.
pub const MAX_IMPACTS: usize = 6;
/// Evidence terms kept per impact.
const MAX_EVIDENCE: usize = 4;
/// The most confident a keyword model may say it is.
pub const MAX_CONFIDENCE: u8 = 70;
/// The most confident a rule about unnamed markets may be.
const MAX_MACRO_CONFIDENCE: u8 = 40;

/// Says which markets an item may influence.
pub trait ImpactModel: Send + Sync {
    /// Stored with every item it assessed, such as `lexicon-1`.
    fn version(&self) -> &'static str;
    /// `rejected` are named markets a classifier model found to be words used in another sense:
    /// they get no `mention` impact, and the macro rules treat them as unnamed.
    fn assess(
        &self,
        words: &Words,
        classification: &Classification,
        rejected: &[InstrumentId],
    ) -> Vec<MarketImpact>;
}

pub struct LexiconImpact;

impl LexiconImpact {
    pub const VERSION: &str = "lexicon-2";
}

fn markets() -> &'static Matcher<usize> {
    static MATCHER: OnceLock<Matcher<usize>> = OnceLock::new();
    MATCHER.get_or_init(|| {
        Matcher::new(
            TRACKED
                .iter()
                .enumerate()
                .flat_map(|(index, market)| market.terms.iter().map(move |term| (*term, index))),
        )
    })
}

fn tones() -> &'static Matcher<Tone> {
    static MATCHER: OnceLock<Matcher<Tone>> = OnceLock::new();
    MATCHER.get_or_init(|| {
        Matcher::new(
            TONE_TERMS
                .iter()
                .flat_map(|(tone, terms)| terms.iter().map(move |term| (*term, *tone))),
        )
    })
}

const fn place(place: Place) -> EvidencePlace {
    match place {
        Place::Headline => EvidencePlace::Headline,
        Place::Section | Place::Body => EvidencePlace::Body,
    }
}

fn evidence<T>(hits: &[&Hit<T>]) -> Vec<ImpactEvidence> {
    let mut found: Vec<ImpactEvidence> = Vec::new();
    for hit in hits {
        if found.iter().any(|known| known.term == hit.word()) {
            continue;
        }
        found.push(ImpactEvidence {
            term: hit.word().to_owned(),
            place: place(hit.place),
        });
        if found.len() == MAX_EVIDENCE {
            break;
        }
    }
    found
}

/// The tracked markets an item names, in `TRACKED`'s order, at most `MAX_IMPACTS`: the markets a
/// classifier model is asked to check (`model`).
pub fn named_markets(words: &Words) -> Vec<InstrumentId> {
    let named = markets().scan_all(words);
    TRACKED
        .iter()
        .enumerate()
        .filter(|(index, _)| named.iter().any(|hit| hit.meaning == *index))
        .map(|(_, market)| market.id())
        .take(MAX_IMPACTS)
        .collect()
}

/// Tone weight: a headline word counts three times a body word.
fn weight(hits: &[Hit<Tone>], tone: Tone) -> u32 {
    hits.iter()
        .filter(|hit| hit.meaning == tone)
        .map(|hit| match hit.place {
            Place::Headline => 3 * hit.count,
            Place::Section => 0,
            Place::Body => hit.count.min(3),
        })
        .sum()
}

/// The way two opposing weights point, if either is there.
fn lean(up: u32, down: u32) -> ImpactDirection {
    match (up, down) {
        (0, 0) => ImpactDirection::Unclear,
        (up, down) if up * 2 >= down * 3 && up > down => ImpactDirection::Up,
        (up, down) if down * 2 >= up * 3 && down > up => ImpactDirection::Down,
        _ => ImpactDirection::Mixed,
    }
}

const fn opposite(direction: ImpactDirection) -> ImpactDirection {
    match direction {
        ImpactDirection::Up => ImpactDirection::Down,
        ImpactDirection::Down => ImpactDirection::Up,
        other => other,
    }
}

/// How long the story's kind usually takes to play out.
pub const fn horizon(category: NewsCategory) -> ImpactHorizon {
    match category {
        NewsCategory::Technical | NewsCategory::Forex => ImpactHorizon::Intraday,
        NewsCategory::Regulation => ImpactHorizon::Weeks,
        NewsCategory::CentralBanks
        | NewsCategory::Macro
        | NewsCategory::Crypto
        | NewsCategory::Commodities
        | NewsCategory::Equities
        | NewsCategory::Geopolitics => ImpactHorizon::Days,
    }
}

impl ImpactModel for LexiconImpact {
    fn version(&self) -> &'static str {
        Self::VERSION
    }

    fn assess(
        &self,
        words: &Words,
        classification: &Classification,
        rejected: &[InstrumentId],
    ) -> Vec<MarketImpact> {
        let named = markets().scan_all(words);
        let tone = tones().scan_all(words);
        let horizon = horizon(classification.primary());
        let mut impacts: Vec<MarketImpact> = Vec::new();
        let tone_hits = |wanted: &[Tone]| -> Vec<&Hit<Tone>> {
            tone.iter()
                .filter(|hit| wanted.contains(&hit.meaning))
                .collect()
        };

        // Markets the item names.
        for (index, market) in TRACKED.iter().enumerate() {
            let hits: Vec<&Hit<usize>> = named.iter().filter(|hit| hit.meaning == index).collect();
            if hits.is_empty() || rejected.contains(&market.id()) {
                continue;
            }
            let in_headline = hits.iter().any(|hit| hit.place == Place::Headline);
            let mentions: u32 = hits.iter().map(|hit| hit.count).sum();
            let direction = lean(weight(&tone, Tone::Up), weight(&tone, Tone::Down));
            let strength = match (in_headline, mentions) {
                (true, count) if count >= 3 => ImpactStrength::High,
                (true, _) => ImpactStrength::Medium,
                (false, count) if count >= 3 => ImpactStrength::Medium,
                (false, _) => ImpactStrength::Low,
            };
            let clear = !matches!(direction, ImpactDirection::Unclear | ImpactDirection::Mixed);
            let confidence = (30
                + if in_headline { 15 } else { 0 }
                + (3 * mentions).min(15)
                + if clear { 10 } else { 0 })
            .min(u32::from(MAX_CONFIDENCE));
            let mut proof = evidence(&hits);
            if clear {
                let wanted = if direction == ImpactDirection::Up {
                    Tone::Up
                } else {
                    Tone::Down
                };
                proof.extend(evidence(&tone_hits(&[wanted])));
                proof.truncate(MAX_EVIDENCE);
            }
            impacts.push(MarketImpact {
                instrument: market.id(),
                channel: ImpactChannel::Mention,
                direction,
                strength,
                horizon,
                confidence: u8::try_from(confidence).unwrap_or(MAX_CONFIDENCE),
                evidence: proof,
            });
        }

        // Markets moved by rates or risk appetite without being named.
        let policy = classification.has(NewsCategory::CentralBanks)
            || classification.has(NewsCategory::Macro);
        let dovish = weight(&tone, Tone::Dovish);
        let hawkish = weight(&tone, Tone::Hawkish);
        let conflict = classification.has(NewsCategory::Geopolitics);
        let escalation = weight(&tone, Tone::Escalation);
        let easing = weight(&tone, Tone::Easing);
        let rules = [
            (
                policy && dovish + hawkish > 0,
                ImpactChannel::MonetaryPolicy,
                lean(dovish, hawkish),
                tone_hits(&[Tone::Dovish, Tone::Hawkish]),
            ),
            (
                conflict && escalation + easing > 0,
                ImpactChannel::RiskSentiment,
                // Easing lifts risk; escalation weighs on it.
                lean(easing, escalation),
                tone_hits(&[Tone::Escalation, Tone::Easing]),
            ),
        ];
        for (applies, channel, risk_direction, hits) in rules {
            if !applies
                || matches!(
                    risk_direction,
                    ImpactDirection::Unclear | ImpactDirection::Mixed
                )
            {
                continue;
            }
            let confidence = (20 + 5 * u32::try_from(hits.len()).unwrap_or(4))
                .min(u32::from(MAX_MACRO_CONFIDENCE));
            for market in TRACKED {
                let direction = match (market.macro_role, channel) {
                    (MacroRole::RiskAsset, _) => risk_direction,
                    // Easier policy lifts gold too; conflict sends money to it.
                    (MacroRole::Haven, ImpactChannel::MonetaryPolicy) => risk_direction,
                    (MacroRole::Haven, _) => opposite(risk_direction),
                    (MacroRole::None, _) => continue,
                };
                if impacts
                    .iter()
                    .any(|impact| impact.instrument.as_str() == market.instrument)
                {
                    continue;
                }
                impacts.push(MarketImpact {
                    instrument: market.id(),
                    channel,
                    direction,
                    strength: ImpactStrength::Low,
                    horizon: ImpactHorizon::Days,
                    confidence: u8::try_from(confidence).unwrap_or(MAX_MACRO_CONFIDENCE),
                    evidence: evidence(&hits),
                });
            }
        }
        impacts.truncate(MAX_IMPACTS);
        impacts
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        intelligence::classify::{Classifier, KeywordClassifier},
        market::InstrumentId,
    };

    fn assess(headline: &str, body: &str) -> Vec<MarketImpact> {
        let words = Words::new(headline, "", body);
        let classification = KeywordClassifier.classify(&words, None);
        LexiconImpact.assess(&words, &classification, &[])
    }

    fn find<'a>(impacts: &'a [MarketImpact], id: &str) -> Option<&'a MarketImpact> {
        impacts
            .iter()
            .find(|impact| impact.instrument.as_str() == id)
    }

    #[test]
    fn every_tracked_market_is_a_valid_perpetual_once() {
        for (index, market) in TRACKED.iter().enumerate() {
            let id = InstrumentId::parse(market.instrument);
            assert!(
                id.as_ref().is_some_and(|id| id.as_str().ends_with("-PERP")),
                "{}",
                market.instrument
            );
            assert!(
                TRACKED[..index]
                    .iter()
                    .all(|earlier| earlier.instrument != market.instrument),
                "{} twice",
                market.instrument
            );
        }
    }

    #[test]
    fn a_named_market_takes_the_headline_tone() {
        let impacts = assess("Bitcoin surges to a record high as ETF inflows jump", "");
        let btc = find(&impacts, "BTC-PERP").unwrap();
        assert_eq!(btc.channel, ImpactChannel::Mention);
        assert_eq!(btc.direction, ImpactDirection::Up);
        assert_eq!(btc.strength, ImpactStrength::Medium);
        assert!(btc.confidence <= MAX_CONFIDENCE);
        assert!(btc.evidence.iter().any(|item| item.term == "bitcoin"));
    }

    #[test]
    fn evidence_names_each_term_once() {
        let impacts = assess("Bitcoin rallies", "Bitcoin rallied again.");
        let terms: Vec<_> = find(&impacts, "BTC-PERP")
            .unwrap()
            .evidence
            .iter()
            .map(|item| item.term.as_str())
            .collect();
        assert_eq!(terms, ["bitcoin", "rall"]);
    }

    #[test]
    fn a_hack_reads_down() {
        let impacts = assess(
            "Ethereum bridge hack drains funds",
            "Ether slid after the exploit.",
        );
        assert_eq!(
            find(&impacts, "ETH-PERP").unwrap().direction,
            ImpactDirection::Down
        );
    }

    #[test]
    fn policy_language_moves_risk_assets_and_gold() {
        let impacts = assess(
            "Fed signals a rate cut in March",
            "Powell said easing is near.",
        );
        let btc = find(&impacts, "BTC-PERP").unwrap();
        assert_eq!(btc.channel, ImpactChannel::MonetaryPolicy);
        assert_eq!(btc.direction, ImpactDirection::Up);
        assert_eq!(btc.strength, ImpactStrength::Low);
        assert!(btc.confidence <= 40);
        assert_eq!(
            find(&impacts, "PAXG-PERP").unwrap().direction,
            ImpactDirection::Up
        );
        assert!(find(&impacts, "SOL-PERP").is_none());
    }

    #[test]
    fn a_rejected_name_is_not_a_mention_and_the_macro_rules_still_reach_it() {
        let words = Words::new(
            "Fed signals a rate cut in March",
            "",
            "Powell said easing is near, and ether in the lab was unrelated.",
        );
        let classification = KeywordClassifier.classify(&words, None);
        let eth = InstrumentId::parse("ETH-PERP").unwrap();
        let named = LexiconImpact.assess(&words, &classification, &[]);
        assert_eq!(
            find(&named, "ETH-PERP").unwrap().channel,
            ImpactChannel::Mention
        );
        let rejected = LexiconImpact.assess(&words, &classification, &[eth]);
        let eth = find(&rejected, "ETH-PERP").unwrap();
        assert_eq!(eth.channel, ImpactChannel::MonetaryPolicy);
        assert_eq!(eth.direction, ImpactDirection::Up);
    }

    #[test]
    fn conflict_sends_gold_the_other_way() {
        let impacts = assess("Iran missile attack hits tankers near Hormuz", "");
        assert_eq!(
            find(&impacts, "BTC-PERP").unwrap().direction,
            ImpactDirection::Down
        );
        let gold = find(&impacts, "PAXG-PERP").unwrap();
        assert_eq!(gold.direction, ImpactDirection::Up);
        assert_eq!(gold.channel, ImpactChannel::RiskSentiment);
    }

    #[test]
    fn plain_stories_influence_nothing() {
        assert!(
            assess(
                "UK retailers expect a flat Christmas",
                "Spending stays cautious."
            )
            .is_empty()
        );
    }

    #[test]
    fn impacts_are_bounded() {
        let impacts = assess(
            "Bitcoin ether solana xrp bnb dogecoin hyperliquid chainlink avalanche arbitrum gold",
            "",
        );
        assert_eq!(impacts.len(), MAX_IMPACTS);
    }
}
