//! Classification: which categories an item belongs to. `Classifier` is the seam a later
//! classifier (the owner's "JEV", or a model) plugs into; `KeywordClassifier` is the first,
//! deterministic one.

use std::sync::OnceLock;

use super::{
    NewsCategory,
    lexicon::CATEGORY_TERMS,
    text::{Hit, Matcher, Place, Words},
};

/// Categories an item may carry besides its first.
pub const MAX_CATEGORIES: usize = 3;
/// Terms kept as evidence of the categories.
const MAX_TERMS: usize = 8;

/// What a classifier decided, best first. Never empty.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Classification {
    pub categories: Vec<NewsCategory>,
    /// The dictionary terms that decided it, for evidence, each once and as people read it.
    pub terms: Vec<&'static str>,
}

impl Classification {
    pub fn primary(&self) -> NewsCategory {
        self.categories[0]
    }

    pub fn has(&self, category: NewsCategory) -> bool {
        self.categories.contains(&category)
    }
}

/// Puts an item in categories. Implementations are deterministic for a given version, so a
/// stored item can say which made it.
pub trait Classifier: Send + Sync {
    /// Stored with every item it classifies, such as `keywords-1`.
    fn version(&self) -> &'static str;
    /// `section_hint` is the category the source's own section maps to, if any.
    fn classify(&self, words: &Words, section_hint: Option<NewsCategory>) -> Classification;
}

/// Scores each category by its dictionary terms: three points a headline match, one a body
/// match (at most four a term), and six for the source's own section. A category needs a third of the
/// best score to be kept.
pub struct KeywordClassifier;

impl KeywordClassifier {
    pub const VERSION: &str = "keywords-1";
}

fn matcher() -> &'static Matcher<NewsCategory> {
    static MATCHER: OnceLock<Matcher<NewsCategory>> = OnceLock::new();
    MATCHER.get_or_init(|| {
        Matcher::new(
            CATEGORY_TERMS
                .iter()
                .flat_map(|(category, terms)| terms.iter().map(move |term| (*term, *category))),
        )
    })
}

fn points(hit: &Hit<NewsCategory>) -> u32 {
    match hit.place {
        Place::Headline => 3 * hit.count.min(2),
        Place::Section => 0,
        Place::Body => hit.count.min(4),
    }
}

impl Classifier for KeywordClassifier {
    fn version(&self) -> &'static str {
        Self::VERSION
    }

    fn classify(&self, words: &Words, section_hint: Option<NewsCategory>) -> Classification {
        let hits = matcher().scan_all(words);
        let mut scores: Vec<(NewsCategory, u32)> = NewsCategory::ALL
            .iter()
            .map(|category| {
                let from_terms: u32 = hits
                    .iter()
                    .filter(|hit| hit.meaning == *category)
                    .map(points)
                    .sum();
                let from_section = if section_hint == Some(*category) {
                    6
                } else {
                    0
                };
                (*category, from_terms + from_section)
            })
            .collect();
        // Highest first; ties keep the declaration order, so the outcome is stable.
        scores.sort_by_key(|score| std::cmp::Reverse(score.1));
        let best = scores[0].1;
        let mut categories: Vec<NewsCategory> = scores
            .iter()
            .filter(|(_, score)| best > 0 && *score * 3 >= best && *score >= 2)
            .take(MAX_CATEGORIES)
            .map(|(category, _)| *category)
            .collect();
        if categories.is_empty() {
            categories.push(section_hint.unwrap_or(NewsCategory::Macro));
        }
        // Each once, though it may be found in the headline and the body.
        let mut terms: Vec<&'static str> = Vec::new();
        for hit in &hits {
            if categories.contains(&hit.meaning)
                && hit.place != Place::Section
                && !terms.contains(&hit.word())
            {
                terms.push(hit.word());
            }
        }
        terms.truncate(MAX_TERMS);
        Classification { categories, terms }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn classify(headline: &str, section: Option<NewsCategory>, body: &str) -> Classification {
        KeywordClassifier.classify(&Words::new(headline, "", body), section)
    }

    #[test]
    fn the_headline_decides_first() {
        let outcome = classify(
            "Fed's Powell signals a rate cut as inflation cools",
            None,
            "Bitcoin traders welcomed the comments.",
        );
        assert_eq!(outcome.primary(), NewsCategory::CentralBanks);
        assert!(outcome.has(NewsCategory::Macro));
        assert!(outcome.terms.contains(&"powell"));
    }

    #[test]
    fn the_source_section_counts() {
        let outcome = classify("Weekly outlook", Some(NewsCategory::Technical), "");
        assert_eq!(outcome.categories, [NewsCategory::Technical]);
    }

    #[test]
    fn something_is_always_chosen() {
        let outcome = classify("A quiet day", None, "");
        assert_eq!(outcome.categories, [NewsCategory::Macro]);
        assert!(outcome.terms.is_empty());
    }

    #[test]
    fn each_term_is_kept_once_as_people_read_it() {
        let outcome = classify(
            "Stablecoins and bitcoin",
            None,
            "Bitcoin and stablecoin issuers.",
        );
        assert_eq!(outcome.terms, ["bitcoin", "stablecoin"]);
    }

    #[test]
    fn categories_are_bounded() {
        let outcome = classify("Fed CPI bitcoin SEC oil stocks dollar war chart", None, "");
        assert!(outcome.categories.len() <= MAX_CATEGORIES);
    }
}
