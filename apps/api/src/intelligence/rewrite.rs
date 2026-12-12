//! Rewriting: the headline and summary Dexera shows for an item. `Rewriter` is the seam where a
//! model may later write in Dexera's voice, once a source's licence allows it (ADR 0019).
//! `NormalizingRewriter` is the first: it tidies the source's headline (whitespace, shouting,
//! wire prefixes, length) and writes the summary from Dexera's own classification and impact
//! assessment, never from the source's text, which it does not read.

use super::{ImpactChannel, ImpactDirection, MarketImpact, NewsCategory, classify::Classification};

/// Characters of a headline, at most.
pub const MAX_HEADLINE_CHARS: usize = 200;
/// Characters of a summary, at most.
pub const MAX_SUMMARY_CHARS: usize = 320;

/// What Dexera shows for an item.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Brief {
    pub headline: String,
    pub summary: String,
}

pub trait Rewriter: Send + Sync {
    /// Stored with every item it wrote, such as `normalize-1`.
    fn version(&self) -> &'static str;
    /// Whether it can present an item with this headline: `rewrite` returns a brief exactly when
    /// this holds, so the ingester skips the model stages for an item it would drop.
    fn presents(&self, headline: &str) -> bool;
    /// None when nothing presentable is left of the headline (`presents` false).
    fn rewrite(
        &self,
        headline: &str,
        classification: &Classification,
        impacts: &[MarketImpact],
    ) -> Option<Brief>;
}

pub struct NormalizingRewriter;

impl NormalizingRewriter {
    pub const VERSION: &str = "normalize-2";
}

/// Wire prefixes that say nothing the page does not already show.
const PREFIXES: [&str; 4] = ["breaking:", "breaking -", "update:", "exclusive:"];

/// The headline, tidied: one line, no control characters, no wire prefix, sentence case when the
/// source shouted it, at most `MAX_HEADLINE_CHARS` cut at a word. Empty when nothing is left.
pub fn normalize_headline(headline: &str) -> String {
    let mut text: String = headline
        .split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    for prefix in PREFIXES {
        if text.len() >= prefix.len()
            && text.is_char_boundary(prefix.len())
            && text[..prefix.len()].eq_ignore_ascii_case(prefix)
        {
            text = text[prefix.len()..].trim_start().to_owned();
        }
    }
    let letters = text.chars().filter(|c| c.is_alphabetic()).count();
    let upper = text.chars().filter(|c| c.is_uppercase()).count();
    if letters >= 12 && upper * 10 >= letters * 8 {
        let lower = text.to_lowercase();
        let mut chars = lower.chars();
        text = chars
            .next()
            .map(|first| first.to_uppercase().chain(chars).collect())
            .unwrap_or_default();
    }
    let text = text.trim_end_matches(['.', ' ']).to_owned();
    if text.chars().count() <= MAX_HEADLINE_CHARS {
        return text;
    }
    let cut: String = text.chars().take(MAX_HEADLINE_CHARS - 1).collect();
    let cut = cut.rsplit_once(' ').map_or(cut.as_str(), |(head, _)| head);
    format!("{}…", cut.trim_end_matches([',', ';', ':', ' ']))
}

/// A category as a summary names it.
const fn noun(category: NewsCategory) -> &'static str {
    match category {
        NewsCategory::CentralBanks => "central banks",
        NewsCategory::Macro => "the economy",
        NewsCategory::Crypto => "crypto",
        NewsCategory::Regulation => "regulation",
        NewsCategory::Commodities => "commodities",
        NewsCategory::Equities => "stocks",
        NewsCategory::Forex => "currencies",
        NewsCategory::Geopolitics => "geopolitics",
        NewsCategory::Technical => "technical levels",
    }
}

/// `a`, `a and b`, `a, b and c`.
fn list(items: &[String]) -> String {
    match items {
        [] => String::new(),
        [one] => one.clone(),
        [head @ .., last] => format!("{} and {last}", head.join(", ")),
    }
}

fn symbol(impact: &MarketImpact) -> String {
    impact.instrument.as_str().split_once('-').map_or_else(
        || impact.instrument.as_str().to_owned(),
        |(base, _)| base.to_owned(),
    )
}

const fn way(direction: ImpactDirection) -> &'static str {
    match direction {
        ImpactDirection::Up => "higher",
        ImpactDirection::Down => "lower",
        ImpactDirection::Mixed => "both ways",
        ImpactDirection::Unclear => "without a clear lean",
    }
}

/// The summary, from Dexera's own reading only.
fn summarize(classification: &Classification, impacts: &[MarketImpact]) -> String {
    let topics: Vec<String> = classification
        .categories
        .iter()
        .map(|category| noun(*category).to_owned())
        .collect();
    let mut sentences = vec![format!("A story about {}.", list(&topics))];
    let named: Vec<&MarketImpact> = impacts
        .iter()
        .filter(|impact| impact.channel == ImpactChannel::Mention)
        .collect();
    if !named.is_empty() {
        let mut by_way: Vec<(ImpactDirection, Vec<String>)> = Vec::new();
        for impact in &named {
            match by_way
                .iter_mut()
                .find(|(direction, _)| *direction == impact.direction)
            {
                Some((_, symbols)) => symbols.push(symbol(impact)),
                None => by_way.push((impact.direction, vec![symbol(impact)])),
            }
        }
        let parts: Vec<String> = by_way
            .iter()
            .map(|(direction, symbols)| format!("{} {}", list(symbols), way(*direction)))
            .collect();
        sentences.push(format!(
            "It names {} and its wording leans {}.",
            list(
                &named
                    .iter()
                    .map(|impact| symbol(impact))
                    .collect::<Vec<_>>()
            ),
            list(&parts)
        ));
    }
    for channel in [ImpactChannel::MonetaryPolicy, ImpactChannel::RiskSentiment] {
        let moved: Vec<&MarketImpact> = impacts
            .iter()
            .filter(|impact| impact.channel == channel)
            .collect();
        if moved.is_empty() {
            continue;
        }
        let symbols = |direction| -> Vec<String> {
            moved
                .iter()
                .filter(|impact| impact.direction == direction)
                .map(|impact| symbol(impact))
                .collect()
        };
        let (up, down) = (symbols(ImpactDirection::Up), symbols(ImpactDirection::Down));
        let reason = match channel {
            ImpactChannel::MonetaryPolicy => "Policy language like this has tended to move",
            _ => "Conflict language like this has tended to move",
        };
        let mut moves = Vec::new();
        if !up.is_empty() {
            moves.push(format!("{} higher", list(&up)));
        }
        if !down.is_empty() {
            moves.push(format!("{} lower", list(&down)));
        }
        sentences.push(format!("{reason} {}.", list(&moves)));
    }
    let summary = sentences.join(" ");
    if summary.chars().count() <= MAX_SUMMARY_CHARS {
        summary
    } else {
        let cut: String = summary.chars().take(MAX_SUMMARY_CHARS - 1).collect();
        format!("{}…", cut.trim_end())
    }
}

impl Rewriter for NormalizingRewriter {
    fn version(&self) -> &'static str {
        Self::VERSION
    }

    fn presents(&self, headline: &str) -> bool {
        normalize_headline(headline)
            .chars()
            .filter(|c| c.is_alphanumeric())
            .count()
            >= 3
    }

    fn rewrite(
        &self,
        headline: &str,
        classification: &Classification,
        impacts: &[MarketImpact],
    ) -> Option<Brief> {
        if !self.presents(headline) {
            return None;
        }
        Some(Brief {
            headline: normalize_headline(headline),
            summary: summarize(classification, impacts),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::intelligence::{
        classify::{Classifier, KeywordClassifier},
        impact::{ImpactModel, LexiconImpact},
        text::Words,
    };

    #[test]
    fn headlines_are_tidied() {
        assert_eq!(
            normalize_headline("  BREAKING:   Fed\n holds   rates. "),
            "Fed holds rates"
        );
        assert_eq!(
            normalize_headline("BITCOIN SOARS PAST ITS RECORD HIGH"),
            "Bitcoin soars past its record high"
        );
        assert_eq!(
            normalize_headline("US CPI rises 0.3% m/m"),
            "US CPI rises 0.3% m/m"
        );
        let long = normalize_headline(&"word ".repeat(100));
        assert!(long.chars().count() <= MAX_HEADLINE_CHARS);
        assert!(long.ends_with('…'));
    }

    #[test]
    fn the_summary_uses_only_dexeras_reading() {
        let headline = "Bitcoin jumps as the Fed signals a rate cut";
        let words = Words::new(headline, "", "");
        let classification = KeywordClassifier.classify(&words, None);
        let impacts = LexiconImpact.assess(&words, &classification, &[]);
        let brief = NormalizingRewriter
            .rewrite(headline, &classification, &impacts)
            .unwrap();
        assert_eq!(brief.headline, headline);
        assert!(brief.summary.starts_with("A story about central banks"));
        assert!(brief.summary.contains("It names BTC"));
        assert!(!brief.summary.contains("investingLive"));
        assert!(!brief.summary.contains("jumps"));
        assert!(brief.summary.chars().count() <= MAX_SUMMARY_CHARS);
    }

    #[test]
    fn an_empty_headline_is_refused() {
        let classification = Classification {
            categories: vec![NewsCategory::Macro],
            terms: Vec::new(),
        };
        assert!(
            NormalizingRewriter
                .rewrite(" .. ", &classification, &[])
                .is_none()
        );
    }
}
