//! The words of an item as the deterministic stages read them, and the dictionary matcher they
//! share. Terms are lower case words separated by spaces; a final `*` matches any ending of the
//! last word (`rall*` matches "rally", "rallies" and "rallied"). Matching is whole words only, so
//! `eth` never matches "method", and where terms start at the same word the longest one counts.

use std::collections::HashMap;

/// Words of the body read, at most: enough for the opening of a story.
pub const MAX_BODY_WORDS: usize = 600;

/// Where a term was found.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Place {
    Headline,
    Section,
    Body,
}

/// An item's words, lower case, by place.
#[derive(Debug, Clone, Default)]
pub struct Words {
    pub headline: Vec<String>,
    pub section: Vec<String>,
    pub body: Vec<String>,
}

/// Splits `text` into lower case words of letters and digits, at most `max`.
pub fn words(text: &str, max: usize) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .take(max)
        .map(str::to_lowercase)
        .collect()
}

impl Words {
    pub fn new(headline: &str, section: &str, body: &str) -> Self {
        Self {
            headline: words(headline, 64),
            section: words(section, 8),
            body: words(body, MAX_BODY_WORDS),
        }
    }

    fn place(&self, place: Place) -> &[String] {
        match place {
            Place::Headline => &self.headline,
            Place::Section => &self.section,
            Place::Body => &self.body,
        }
    }
}

/// One dictionary entry: its words, and what it stands for.
struct Entry<T> {
    words: Vec<String>,
    /// The last word matches any word it begins.
    prefix: bool,
    term: &'static str,
    meaning: T,
}

/// A term found, where, and how many times.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hit<T> {
    pub term: &'static str,
    pub meaning: T,
    pub place: Place,
    pub count: u32,
}

impl<T> Hit<T> {
    /// The term as people read it, without the `*` that marks a prefix.
    pub fn word(&self) -> &'static str {
        self.term.trim_end_matches('*')
    }
}

/// Finds terms by their first word, so a scan costs one lookup per word.
pub struct Matcher<T> {
    entries: Vec<Entry<T>>,
    by_first: HashMap<String, Vec<usize>>,
    /// Entries whose only word is a prefix, by its first two characters.
    prefixes: HashMap<String, Vec<usize>>,
}

impl<T: Copy> Matcher<T> {
    pub fn new(terms: impl IntoIterator<Item = (&'static str, T)>) -> Self {
        let mut matcher = Self {
            entries: Vec::new(),
            by_first: HashMap::new(),
            prefixes: HashMap::new(),
        };
        for (term, meaning) in terms {
            let prefix = term.ends_with('*');
            let words: Vec<String> = term
                .trim_end_matches('*')
                .split(' ')
                .map(str::to_owned)
                .collect();
            let index = matcher.entries.len();
            if prefix && words.len() == 1 {
                matcher
                    .prefixes
                    .entry(words[0].chars().take(2).collect())
                    .or_default()
                    .push(index);
            } else {
                matcher
                    .by_first
                    .entry(words[0].clone())
                    .or_default()
                    .push(index);
            }
            matcher.entries.push(Entry {
                words,
                prefix,
                term,
                meaning,
            });
        }
        matcher
    }

    fn matches_at(entry: &Entry<T>, words: &[String], start: usize) -> bool {
        let count = entry.words.len();
        if start + count > words.len() {
            return false;
        }
        entry.words.iter().enumerate().all(|(offset, word)| {
            let candidate = &words[start + offset];
            if entry.prefix && offset + 1 == count {
                candidate.starts_with(word.as_str())
            } else {
                candidate == word
            }
        })
    }

    /// Every term found in `place`, once each with its count, in dictionary order.
    pub fn scan(&self, words: &Words, place: Place) -> Vec<Hit<T>> {
        let text = words.place(place);
        let mut counts = vec![0_u32; self.entries.len()];
        for start in 0..text.len() {
            if let Some(indices) = self.by_first.get(&text[start]) {
                // The longest term here wins, so "bitcoin cash" is not also "bitcoin".
                let found: Vec<usize> = indices
                    .iter()
                    .copied()
                    .filter(|&index| Self::matches_at(&self.entries[index], text, start))
                    .collect();
                let longest = found
                    .iter()
                    .map(|&index| self.entries[index].words.len())
                    .max()
                    .unwrap_or(0);
                for index in found {
                    if self.entries[index].words.len() == longest {
                        counts[index] += 1;
                    }
                }
            }
            let head: String = text[start].chars().take(2).collect();
            for &index in self.prefixes.get(&head).into_iter().flatten() {
                if text[start].starts_with(self.entries[index].words[0].as_str()) {
                    counts[index] += 1;
                }
            }
        }
        counts
            .into_iter()
            .enumerate()
            .filter(|(_, count)| *count > 0)
            .map(|(index, count)| Hit {
                term: self.entries[index].term,
                meaning: self.entries[index].meaning,
                place,
                count,
            })
            .collect()
    }

    /// `scan` over every place, headline first.
    pub fn scan_all(&self, words: &Words) -> Vec<Hit<T>> {
        [Place::Headline, Place::Section, Place::Body]
            .into_iter()
            .flat_map(|place| self.scan(words, place))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_whole_words_phrases_and_prefixes() {
        let matcher = Matcher::new([
            ("eth", 1),
            ("rate cut", 2),
            ("rall*", 3),
            ("record high*", 4),
        ]);
        let text = Words::new(
            "ETH rallies as rate cut bets grow; method unchanged, record highs",
            "",
            "Rally rallied. Rate, cut.",
        );
        let headline = matcher.scan(&text, Place::Headline);
        let terms: Vec<_> = headline.iter().map(|hit| (hit.term, hit.count)).collect();
        assert_eq!(
            terms,
            [
                ("eth", 1),
                ("rate cut", 1),
                ("rall*", 1),
                ("record high*", 1)
            ]
        );
        let body = matcher.scan(&text, Place::Body);
        let terms: Vec<_> = body.iter().map(|hit| (hit.term, hit.count)).collect();
        // "Rate, cut" is still the two words in a row once punctuation goes.
        assert_eq!(terms, [("rate cut", 1), ("rall*", 2)]);
    }

    #[test]
    fn the_longest_term_at_a_word_wins() {
        let matcher = Matcher::new([("bitcoin", 1), ("bitcoin cash", 2)]);
        let text = Words::new("Bitcoin cash slips while bitcoin holds", "", "");
        let terms: Vec<_> = matcher
            .scan(&text, Place::Headline)
            .iter()
            .map(|hit| (hit.term, hit.count))
            .collect();
        assert_eq!(terms, [("bitcoin", 1), ("bitcoin cash", 1)]);
    }

    #[test]
    fn bounds_the_words_read() {
        let body = "word ".repeat(MAX_BODY_WORDS * 2);
        assert_eq!(Words::new("", "", &body).body.len(), MAX_BODY_WORDS);
    }
}
