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

/// The API a model answers through.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Api {
    /// Typed questions answered with probabilities (`POST /api/alpha/decisions`).
    Decisions,
    /// Chat completions returning one JSON object (`POST /api/v1/chat/completions`).
    Chat,
}

/// A model on OpenRouter: its id and the API it answers through. Routes are built only from the
/// constants in `models`, so a request can only name a model Dexera chose.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Model {
    pub id: &'static str,
    pub api: Api,
}

impl Model {
    /// Whether it is one of OpenRouter's free variants, which its id says.
    pub fn is_free(self) -> bool {
        self.id.ends_with(":free")
    }

    /// Who makes it: the part of its id before the slash.
    pub fn vendor(self) -> &'static str {
        self.id
            .split_once('/')
            .map_or(self.id, |(vendor, _)| vendor)
    }
}

/// The free models Dexera routes to. Free models come and go: a route names two from different
/// families where there are two, and replacing one is a code change that bumps the prompts of
/// the roles using it.
pub mod models {
    use super::{Api, Model};

    /// Perplexity's decision model (Qwen based, open weights).
    pub const DECIDER: Model = Model {
        id: "perplexity/pplx-decider-v1.3:free",
        api: Api::Decisions,
    };
    /// Its distilled, smaller sibling with the same contract.
    pub const DECIDER_FLASH: Model = Model {
        id: "perplexity/pplx-decider-flash-v1.3:free",
        api: Api::Decisions,
    };
    /// Google's open Gemma 4, 31B dense. Takes `response_format`.
    pub const GEMMA: Model = Model {
        id: "google/gemma-4-31b-it:free",
        api: Api::Chat,
    };
    /// Meta's Muse Ember 1.1. Takes strict structured outputs.
    pub const MUSE_EMBER: Model = Model {
        id: "meta/muse-ember-1.1:free",
        api: Api::Chat,
    };
    /// NVIDIA's Nemotron 3.5 Super, 120B with 12B active. Takes strict structured outputs.
    pub const NEMOTRON_SUPER: Model = Model {
        id: "nvidia/nemotron-3.5-super-vl:free",
        api: Api::Chat,
    };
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

    /// The API its models answer through.
    pub const fn api(self) -> Api {
        match self {
            Self::Classifier | Self::Tagger => Api::Decisions,
            Self::Rewriter | Self::Analyst | Self::Assistant => Api::Chat,
        }
    }

    /// Its route: the models it may use, the first preferred, each free and answering through
    /// `api`. Empty for a role without a free model.
    pub const fn models(self) -> &'static [Model] {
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

/// A role's prompt and its version, stored with every output it made together with the model
/// that answered. Bump the version with any change to the prompt, its thresholds or its route.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Prompt {
    pub role: Role,
    pub version: &'static str,
}

impl Prompt {
    /// The version stored with an output: `classify-1@perplexity/pplx-decider-v1.3:free`.
    pub fn stamp(self, model: &str) -> String {
        format!("{}@{model}", self.version)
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
    /// One of the role's models: the Decisions API takes no fallback list, so the stage walks
    /// the route itself.
    pub model: Model,
    pub data: DataUse,
    /// The text judged, as JSON so its fields cannot be mistaken for instructions.
    pub state: String,
    pub questions: Vec<Question>,
}

/// What a decision model answered, checked: each question's probability that it holds, or None
/// where it refused or did not answer.
#[derive(Debug, Clone, PartialEq)]
pub struct DecisionReply {
    /// The model that answered, as OpenRouter names it, checked; the one asked when OpenRouter
    /// names none or something that is not a model id.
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
    /// Its route (`Role::models`) is sent as OpenRouter's `models` list, tried in order.
    pub role: Role,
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
    /// The model of the route that answered, checked as `DecisionReply::model` is; the route's
    /// first when OpenRouter names none.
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
    /// The run's allowance is spent, so it was never sent.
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_route_is_free_answers_through_its_roles_api_and_spans_families() {
        for role in Role::ALL {
            let route = role.models();
            assert!(route.len() <= 2, "{}", role.name());
            for model in route {
                assert!(model.is_free(), "{}", model.id);
                assert_eq!(model.api, role.api(), "{}", model.id);
            }
            // Perplexity has the only free decision models: the fallback differs in size, and
            // the deterministic stage stays behind both.
            if let [first, second] = route {
                assert_ne!(first, second);
                if role.api() == Api::Chat {
                    assert_ne!(first.vendor(), second.vendor(), "{}", role.name());
                }
            }
        }
    }

    #[test]
    fn personal_data_never_goes_to_a_free_model() {
        for role in Role::ALL {
            assert_eq!(
                role.data().allows_free(),
                !role.models().is_empty(),
                "{}",
                role.name()
            );
        }
        assert!(!Role::Assistant.data().allows_free());
    }

    #[test]
    fn a_stamp_names_the_prompt_and_the_model() {
        let prompt = Prompt {
            role: Role::Classifier,
            version: "classify-1",
        };
        assert_eq!(
            prompt.stamp(models::DECIDER.id),
            "classify-1@perplexity/pplx-decider-v1.3:free"
        );
        assert_eq!(models::GEMMA.vendor(), "google");
    }
}
