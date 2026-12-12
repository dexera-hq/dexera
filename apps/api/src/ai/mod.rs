//! Language models through OpenRouter ([ADR 0029]): the roles Dexera gives models, the models
//! each role may use, the provider seam every call goes through, and the daily allowance that
//! bounds them.
//!
//! A role is one job with one prompt, a short list of free models (the first, then its fallback)
//! and the data it may carry. Every call goes through `ModelProvider`, whose Worker adapter
//! (`worker_entry::openrouter`) speaks OpenRouter and whose test and local stand-ins live in
//! `mock::models` ([ADR 0006]). Vendor payloads never leave `openrouter`: the rest of Dexera sees
//! `DecisionReply` and `CompletionReply`, already checked for shape and size.
//!
//! What a model returns is untrusted text. Each role validates it into Dexera's own types and
//! falls back to the deterministic stage when a model fails, times out, is over its allowance or
//! answers something invalid, so a model can make a reading better but never makes one fail.
//! Nothing a model says reaches trading, signing or risk controls.
//!
//! [ADR 0029]: ../../../../docs/decisions/0029-ai-through-openrouter.md
//! [ADR 0006]: ../../../../docs/decisions/0006-mock-providers.md

pub mod allowance;
pub mod openrouter;

use std::fmt;

use async_trait::async_trait;

pub use self::allowance::Allowance;

/// The kill switch: a Worker variable or secret that, set to anything but empty, `0`, `false` or
/// `off` (`budget::switched_on`), stops every model call at the next run without a deploy. The
/// stages then run deterministically, as with `AI_MODELS` unset.
pub const PAUSE_MODELS: &str = "PAUSE_AI_MODELS";

/// A free model on OpenRouter, by its id. Free models come and go: a route names two from
/// different families, and replacing one is a code change that bumps the role's prompt version.
pub mod models {
    /// Perplexity's decision model (Qwen based, open weights), free through the Decisions API.
    pub const DECIDER: &str = "perplexity/pplx-decider-v1.3:free";
    /// Its distilled, smaller sibling with the same contract.
    pub const DECIDER_FLASH: &str = "perplexity/pplx-decider-flash-v1.3:free";
    /// Google's open Gemma 4, 31B dense. Takes `response_format`.
    pub const GEMMA: &str = "google/gemma-4-31b-it:free";
    /// Meta's Muse Ember 1.1. Takes strict structured outputs.
    pub const MUSE_EMBER: &str = "meta/muse-ember-1.1:free";
    /// NVIDIA's Nemotron 3.5 Super, 120B with 12B active. Takes strict structured outputs.
    pub const NEMOTRON_SUPER: &str = "nvidia/nemotron-3.5-super-vl:free";
}

/// A job Dexera gives a model.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    /// Which categories a story is about and which named markets it really concerns.
    Classifier,
    /// Which of Dexera's tags a story carries, finer than its categories. Not built: the plan's
    /// "Tags" stage says what a thread adds.
    Tagger,
    /// Dexera's own headline and summary, where the source's licence allows it.
    Rewriter,
    /// Impact assessments from a story and the market context, citing their evidence. Not built.
    Analyst,
    /// The contextual assistant people talk to. Not built: it carries personal data.
    Assistant,
}

impl Role {
    pub const ALL: [Self; 5] = [
        Self::Classifier,
        Self::Tagger,
        Self::Rewriter,
        Self::Analyst,
        Self::Assistant,
    ];

    /// The name logs give it.
    pub const fn name(self) -> &'static str {
        match self {
            Self::Classifier => "classifier",
            Self::Tagger => "tagger",
            Self::Rewriter => "rewriter",
            Self::Analyst => "analyst",
            Self::Assistant => "assistant",
        }
    }

    /// The models it may use, the first preferred. Each a free model; an empty list for a role
    /// that is not built.
    pub const fn models(self) -> &'static [&'static str] {
        match self {
            Self::Classifier | Self::Tagger => &[models::DECIDER, models::DECIDER_FLASH],
            Self::Rewriter => &[models::GEMMA, models::MUSE_EMBER],
            Self::Analyst => &[models::NEMOTRON_SUPER, models::MUSE_EMBER],
            Self::Assistant => &[],
        }
    }

    /// The most its prompts may carry: a request carrying more is refused before it is sent.
    pub const fn data(self) -> DataUse {
        match self {
            Self::Classifier | Self::Tagger | Self::Rewriter | Self::Analyst => DataUse::Licensed,
            Self::Assistant => DataUse::Personal,
        }
    }
}

/// What a prompt carries, which decides where it may go, least sensitive first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum DataUse {
    /// What Dexera already shows everyone: a headline it links, market data, the calendar. Free
    /// endpoints, which may log or train on prompts, may read it.
    Public,
    /// A source's text, sent only where its licence allows a model to read it. The owner accepts
    /// that free endpoints may log or train on it (ADR 0029), so it routes as `Public` does; the
    /// level stays so a role's ceiling and the licence check stay explicit.
    Licensed,
    /// Anything about a person: their messages, wallets, alerts or portfolio. Only to endpoints
    /// with zero data retention, never to a free model. No role sends it yet.
    Personal,
}

impl DataUse {
    /// Whether a free model may read it.
    pub const fn allows_free(self) -> bool {
        !matches!(self, Self::Personal)
    }
}

/// Whether `model` is one of OpenRouter's free variants.
pub fn is_free(model: &str) -> bool {
    model.ends_with(":free") || model == "openrouter/free"
}

/// A yes or no question a decision model answers with a probability.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Question {
    /// 1 to 64 ASCII letters, digits, `_` and `-`, which every decision model accepts.
    pub key: String,
    pub instructions: String,
}

/// A request to a decision model: a state to judge and the questions to judge it by.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecisionRequest {
    pub role: Role,
    pub model: &'static str,
    pub data: DataUse,
    /// The text judged, as JSON so its fields cannot be mistaken for instructions.
    pub state: String,
    pub questions: Vec<Question>,
}

/// What a decision model answered, checked: each question's probability that it holds, or None
/// where it refused or did not answer.
#[derive(Debug, Clone, PartialEq)]
pub struct DecisionReply {
    /// The model that answered, as OpenRouter names it.
    pub model: String,
    pub answers: Vec<(String, Option<f64>)>,
}

impl DecisionReply {
    /// The probability for `key`, if it was answered.
    pub fn probability(&self, key: &str) -> Option<f64> {
        self.answers
            .iter()
            .find(|(answered, _)| answered == key)
            .and_then(|(_, probability)| *probability)
    }
}

/// A request to a chat model for one JSON object.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompletionRequest {
    pub role: Role,
    /// Tried in order by OpenRouter (`models`), the first preferred.
    pub models: &'static [&'static str],
    pub data: DataUse,
    pub system: &'static str,
    /// The material, as JSON so its fields cannot be mistaken for instructions.
    pub user: String,
    /// The JSON schema the answer must follow, and its name.
    pub schema_name: &'static str,
    pub schema: &'static str,
    pub max_tokens: u32,
}

/// What a chat model answered: its message, not yet validated beyond being text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompletionReply {
    pub model: String,
    pub content: String,
}

/// Why a call gave nothing usable. Logged by name; nothing of the prompt or reply is logged.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModelError {
    /// OpenRouter or the provider is rate limiting (429).
    RateLimited,
    /// Any other status that is not a success, or an error inside a 200.
    Rejected(u16),
    /// No connection.
    Unreachable,
    /// No answer in time.
    Timeout,
    /// An answer that is not the expected shape, or larger than allowed.
    Malformed,
    /// The request breaks Dexera's own rules (personal data to a free model, an empty route),
    /// so it was never sent.
    Refused,
    /// The day's allowance is spent, or the kill switch is on.
    OverAllowance,
}

impl ModelError {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::RateLimited => "rate_limited",
            Self::Rejected(_) => "rejected",
            Self::Unreachable => "unreachable",
            Self::Timeout => "timeout",
            Self::Malformed => "malformed",
            Self::Refused => "refused",
            Self::OverAllowance => "over_allowance",
        }
    }
}

impl fmt::Display for ModelError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.as_str())
    }
}

/// Answers model requests. The Worker's is OpenRouter (`worker_entry::openrouter`); tests and
/// local development use `mock::models`.
#[async_trait]
pub trait ModelProvider: Send + Sync {
    async fn decide(&self, request: &DecisionRequest) -> Result<DecisionReply, ModelError>;
    async fn complete(&self, request: &CompletionRequest) -> Result<CompletionReply, ModelError>;
}

/// Longest model id kept in a version.
const MAX_MODEL_ID: usize = 96;

/// The version stored with an output: the prompt's, then the model that answered, such as
/// `classify-1@perplexity/pplx-decider-v1.3:free`. A model id OpenRouter reports in an unexpected
/// form is replaced by the one requested.
pub fn version(prompt: &str, answered: &str, requested: &str) -> String {
    let plausible = !answered.is_empty()
        && answered.len() <= MAX_MODEL_ID
        && answered
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"/._:~-".contains(&byte));
    format!("{prompt}@{}", if plausible { answered } else { requested })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_built_role_has_two_free_models_from_different_families() {
        for role in Role::ALL {
            let models = role.models();
            if models.is_empty() {
                continue;
            }
            assert_eq!(models.len(), 2, "{}", role.name());
            assert!(models.iter().all(|model| is_free(model)));
            if !matches!(role, Role::Classifier | Role::Tagger) {
                let vendor = |model: &str| model.split('/').next().unwrap_or("").to_owned();
                assert_ne!(vendor(models[0]), vendor(models[1]), "{}", role.name());
            }
        }
        // Perplexity has the only free decision models: the fallback differs in size, and the
        // deterministic stage stays behind both.
        for role in [Role::Classifier, Role::Tagger] {
            assert_ne!(role.models()[0], role.models()[1]);
        }
    }

    #[test]
    fn personal_data_never_goes_to_a_free_model() {
        assert!(!Role::Assistant.data().allows_free());
        assert!(Role::Assistant.models().is_empty());
        for role in [
            Role::Classifier,
            Role::Tagger,
            Role::Rewriter,
            Role::Analyst,
        ] {
            assert!(role.data().allows_free());
        }
    }

    #[test]
    fn versions_name_the_prompt_and_the_model() {
        assert_eq!(
            version("classify-1", "perplexity/pplx-decider-v1.3-20261101", "x"),
            "classify-1@perplexity/pplx-decider-v1.3-20261101"
        );
        assert_eq!(
            version("rewrite-1", "bad model\nid", models::GEMMA),
            format!("rewrite-1@{}", models::GEMMA)
        );
        assert_eq!(
            version("rewrite-1", "", models::GEMMA),
            format!("rewrite-1@{}", models::GEMMA)
        );
    }
}
