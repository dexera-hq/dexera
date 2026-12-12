//! The stages a new story goes through, in one place: the deterministic classifier, impact model
//! and rewriter, each with the model-backed stage that may improve on it where models are on
//! (ADR 0029). The ingester hands it a story and stores what it reads; a later stage, such as
//! tags or article text, is added here and nowhere else.

use std::sync::Arc;

use super::{
    MarketImpact, NewsCategory, Provenance,
    classify::{self, Classification, Classifier},
    impact::{self, ImpactModel, named_markets},
    model::{Classified, ModelStages, StoryInput, Written},
    rewrite::{self, Brief, Rewriter},
    source::FeedSource,
    text::Words,
};

/// The three stages every new item goes through, and the models that may improve on the
/// classifier and the rewriter. Without models, the deterministic stages decide alone.
#[derive(Clone)]
pub struct Pipeline {
    pub classifier: Arc<dyn Classifier>,
    pub impact: Arc<dyn ImpactModel>,
    pub rewriter: Arc<dyn Rewriter>,
    pub models: Option<Arc<ModelStages>>,
}

/// What the pipeline read of a story: what Dexera stores beside what the source allows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reading {
    pub classification: Classification,
    pub impacts: Vec<MarketImpact>,
    pub brief: Brief,
    pub provenance: Provenance,
}

impl Pipeline {
    /// The deterministic stages: keywords, the lexicon and normalization.
    pub fn deterministic() -> Self {
        Self {
            classifier: Arc::new(classify::KeywordClassifier),
            impact: Arc::new(impact::LexiconImpact),
            rewriter: Arc::new(rewrite::NormalizingRewriter),
            models: None,
        }
    }

    /// The deterministic stages, with `models` trying first where they are configured.
    #[must_use]
    pub fn with_models(mut self, models: Option<Arc<ModelStages>>) -> Self {
        self.models = models;
        self
    }

    /// Whether the rewriter can present a story with this headline. One it cannot is never
    /// stored, so the ingester drops it before `read`, which spends model calls.
    pub fn presents(&self, headline: &str) -> bool {
        self.rewriter.presents(headline)
    }

    /// Reads a story from `feed`: its categories, its impacts and Dexera's brief, with what made
    /// each. `section` is the category the source's section suggests. None when the rewriter
    /// cannot present it.
    pub async fn read(
        &self,
        feed: &FeedSource,
        story: &StoryInput<'_>,
        section: Option<NewsCategory>,
    ) -> Option<Reading> {
        let words = Words::new(story.headline, story.section, story.text);
        let keyword = Classified::deterministic(
            self.classifier.classify(&words, section),
            self.classifier.version(),
        );
        let classified = match &self.models {
            Some(models) => {
                models
                    .classify(feed, story, &named_markets(&words), keyword)
                    .await
            }
            None => keyword,
        };
        // A named market the classifier model found to be a word used in another sense is not
        // one the story names.
        let impacts = self
            .impact
            .assess(&words, &classified.classification, &classified.rejected);
        let brief = Written::deterministic(
            self.rewriter
                .rewrite(story.headline, &classified.classification, &impacts)?,
            self.rewriter.version(),
        );
        let written = match &self.models {
            Some(models) => {
                models
                    .rewrite(feed, story, &classified.classification, &impacts, brief)
                    .await
            }
            None => brief,
        };
        Some(Reading {
            classification: classified.classification,
            impacts,
            brief: written.brief,
            provenance: Provenance {
                classifier: classified.version,
                rewriter: written.version,
                impact_model: self.impact.version().to_owned(),
                stored: feed.stores.to_vec(),
            },
        })
    }
}
