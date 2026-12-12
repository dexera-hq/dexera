//! Stand-ins for OpenRouter (ADR 0006, ADR 0029): `MockModels` answers like a model would, from
//! Dexera's own deterministic stages, for local development (`AI_MODELS=mock`), and
//! `ScriptedModels` answers what a test queued and keeps what it was asked.

use std::{
    collections::VecDeque,
    sync::{Mutex, MutexGuard},
};

use async_trait::async_trait;
use serde_json::{Value, json};

use crate::{
    ai::{
        CompletionReply, CompletionRequest, DecisionReply, DecisionRequest, ModelError,
        ModelProvider,
    },
    intelligence::{
        NewsCategory,
        classify::{Classifier, KeywordClassifier},
        rewrite::normalize_headline,
        text::Words,
    },
};

fn field<'a>(document: &'a Value, name: &str) -> &'a str {
    document
        .get(name)
        .and_then(Value::as_str)
        .unwrap_or_default()
}

/// Answers from the keyword classifier: its categories hold, every named market is a subject,
/// and a brief is the tidied headline with a summary that says it is simulated.
pub struct MockModels;

#[async_trait]
impl ModelProvider for MockModels {
    async fn decide(&self, request: &DecisionRequest) -> Result<DecisionReply, ModelError> {
        let state: Value =
            serde_json::from_str(&request.state).map_err(|_| ModelError::Malformed)?;
        let words = Words::new(
            field(&state, "headline"),
            field(&state, "section"),
            field(&state, "text"),
        );
        let classification = KeywordClassifier.classify(&words, None);
        let answers = request
            .questions
            .iter()
            .map(|question| {
                let holds = match question.key.strip_prefix("category_") {
                    Some(name) => NewsCategory::ALL
                        .iter()
                        .any(|category| category.as_str() == name && classification.has(*category)),
                    None => true,
                };
                (question.key.clone(), Some(if holds { 0.85 } else { 0.1 }))
            })
            .collect();
        Ok(DecisionReply {
            model: request.model.to_owned(),
            answers,
        })
    }

    async fn complete(&self, request: &CompletionRequest) -> Result<CompletionReply, ModelError> {
        let story: Value =
            serde_json::from_str(&request.user).map_err(|_| ModelError::Malformed)?;
        let content = json!({
            "headline": normalize_headline(field(&story, "headline")),
            "summary": "A simulated model summary of this story, written for local development.",
        });
        Ok(CompletionReply {
            model: request
                .models
                .first()
                .copied()
                .unwrap_or_default()
                .to_owned(),
            content: content.to_string(),
        })
    }
}

/// Answers each call with the next queued result, or `Unreachable` when none is left, and keeps
/// every request for the test to read.
#[derive(Default)]
pub struct ScriptedModels {
    decisions: Mutex<VecDeque<Result<DecisionReply, ModelError>>>,
    completions: Mutex<VecDeque<Result<CompletionReply, ModelError>>>,
    decided: Mutex<Vec<DecisionRequest>>,
    completed: Mutex<Vec<CompletionRequest>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl ScriptedModels {
    pub fn decision(&self, result: Result<DecisionReply, ModelError>) -> &Self {
        lock(&self.decisions).push_back(result);
        self
    }

    pub fn completion(&self, result: Result<CompletionReply, ModelError>) -> &Self {
        lock(&self.completions).push_back(result);
        self
    }

    /// The decision requests made so far.
    pub fn decided(&self) -> Vec<DecisionRequest> {
        lock(&self.decided).clone()
    }

    /// The completion requests made so far.
    pub fn completed(&self) -> Vec<CompletionRequest> {
        lock(&self.completed).clone()
    }
}

#[async_trait]
impl ModelProvider for ScriptedModels {
    async fn decide(&self, request: &DecisionRequest) -> Result<DecisionReply, ModelError> {
        lock(&self.decided).push(request.clone());
        lock(&self.decisions)
            .pop_front()
            .unwrap_or(Err(ModelError::Unreachable))
    }

    async fn complete(&self, request: &CompletionRequest) -> Result<CompletionReply, ModelError> {
        lock(&self.completed).push(request.clone());
        lock(&self.completions)
            .pop_front()
            .unwrap_or(Err(ModelError::Unreachable))
    }
}
