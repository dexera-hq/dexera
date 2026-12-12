//! OpenRouter's wire format, kept here so no vendor payload reaches the rest of Dexera: the bodies
//! Dexera sends to the Decisions API (`POST /api/alpha/decisions`) and to chat completions
//! (`POST /api/v1/chat/completions`), and the checked reading of what comes back. Pure functions,
//! so they run in native tests; the Worker's adapter (`worker_entry::openrouter`) only moves bytes.
//!
//! Every body Dexera sends caps the price at zero (`provider.max_price`), so a request that
//! OpenRouter could only route to a paid endpoint fails instead of spending money, and asks for
//! endpoints that support every parameter sent (`require_parameters`). Public and licensed
//! material may go to free endpoints that log or train on prompts, which the owner accepts (ADR
//! 0029). Personal data goes only to zero data retention endpoints that do not collect data and
//! never to a free model, which `check` refuses before anything is sent.

use serde_json::{Map, Value, json};

use super::{
    Api, CompletionReply, CompletionRequest, DataUse, DecisionReply, DecisionRequest, Model,
    ModelError, Role,
};

pub const DECISIONS_URL: &str = "https://openrouter.ai/api/alpha/decisions";
pub const COMPLETIONS_URL: &str = "https://openrouter.ai/api/v1/chat/completions";
/// Sent as `HTTP-Referer` and `X-OpenRouter-Title`, which attribute requests to the app.
pub const REFERER: &str = "https://usedexera.com";
pub const TITLE: &str = "Dexera";
/// Largest reply read; a larger one is malformed.
pub const MAX_REPLY_BYTES: usize = 64 * 1024;
/// Longest message content kept.
const MAX_CONTENT_BYTES: usize = 16 * 1024;
/// Questions one decision request may ask.
pub const MAX_QUESTIONS: usize = 24;
/// Longest state sent.
pub const MAX_STATE_BYTES: usize = 16 * 1024;
/// Longest model id read from a reply.
const MAX_MODEL_ID: usize = 96;

/// The routing preferences for what a request carries.
fn provider(data: DataUse) -> Value {
    let mut provider = Map::new();
    provider.insert("require_parameters".into(), json!(true));
    provider.insert(
        "max_price".into(),
        json!({ "prompt": 0, "completion": 0, "request": 0 }),
    );
    match data {
        DataUse::Public | DataUse::Licensed => {}
        DataUse::Personal => {
            provider.remove("max_price");
            provider.insert("data_collection".into(), json!("deny"));
            provider.insert("zdr".into(), json!(true));
        }
    }
    Value::Object(provider)
}

fn key_is_valid(key: &str) -> bool {
    (1..=64).contains(&key.len())
        && key
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

/// Refuses a request that breaks Dexera's rules: more sensitive data than its role may carry, a
/// model of another API, personal data to a free model, a paid model in a free route, or no
/// model at all.
fn check(role: Role, api: Api, data: DataUse, models: &[Model]) -> Result<(), ModelError> {
    if models.is_empty()
        || data > role.data()
        || role.api() != api
        || models.iter().any(|model| model.api != api)
    {
        return Err(ModelError::Refused);
    }
    if !data.allows_free() && models.iter().any(|model| model.is_free()) {
        return Err(ModelError::Refused);
    }
    // A free route must stay free: a paid model in it could be billed on a fallback.
    if data.allows_free() && !models.iter().all(|model| model.is_free()) {
        return Err(ModelError::Refused);
    }
    Ok(())
}

/// The body of a decision request.
pub fn decision_body(request: &DecisionRequest) -> Result<String, ModelError> {
    if !request.role.models().contains(&request.model) {
        return Err(ModelError::Refused);
    }
    check(request.role, Api::Decisions, request.data, &[request.model])?;
    if request.questions.is_empty()
        || request.questions.len() > MAX_QUESTIONS
        || request.state.len() > MAX_STATE_BYTES
        || !request
            .questions
            .iter()
            .all(|question| key_is_valid(&question.key))
    {
        return Err(ModelError::Refused);
    }
    let questions: Map<String, Value> = request
        .questions
        .iter()
        .map(|question| {
            (
                question.key.clone(),
                json!({ "type": "noul", "instructions": question.instructions }),
            )
        })
        .collect();
    Ok(json!({
        "model": request.model.id,
        "state": request.state,
        "questions": questions,
        "provider": provider(request.data),
    })
    .to_string())
}

/// The body of a chat completion request for one JSON object.
pub fn completion_body(request: &CompletionRequest) -> Result<String, ModelError> {
    let route = request.role.models();
    check(request.role, Api::Chat, request.data, route)?;
    let schema: Value = serde_json::from_str(request.schema).map_err(|_| ModelError::Refused)?;
    Ok(json!({
        "models": route.iter().map(|model| model.id).collect::<Vec<_>>(),
        "messages": [
            { "role": "system", "content": request.system },
            { "role": "user", "content": request.user },
        ],
        "response_format": {
            "type": "json_schema",
            "json_schema": { "name": request.schema_name, "strict": true, "schema": schema },
        },
        "plugins": [{ "id": "response-healing" }],
        "max_tokens": request.max_tokens,
        "temperature": 0.2,
        "stream": false,
        "provider": provider(request.data),
    })
    .to_string())
}

/// The error a status or an `error` object stands for.
fn error_for(code: u16) -> ModelError {
    match code {
        429 => ModelError::RateLimited,
        code => ModelError::Rejected(code),
    }
}

/// Reads the JSON of a reply, or the error it stands for. OpenRouter reports some failures as a
/// 200 with an `error` object, so a success status is not enough.
fn document(status: u16, body: &[u8]) -> Result<Map<String, Value>, ModelError> {
    if !(200..300).contains(&status) {
        return Err(error_for(status));
    }
    if body.len() > MAX_REPLY_BYTES {
        return Err(ModelError::Malformed);
    }
    let Ok(Value::Object(document)) = serde_json::from_slice::<Value>(body) else {
        return Err(ModelError::Malformed);
    };
    if let Some(error) = document.get("error") {
        let code = error
            .get("code")
            .and_then(Value::as_u64)
            .and_then(|code| u16::try_from(code).ok())
            .unwrap_or(status);
        return Err(error_for(code));
    }
    Ok(document)
}

/// The model a reply names, if it looks like a model id, else `asked`.
fn model(document: &Map<String, Value>, asked: Model) -> String {
    document
        .get("model")
        .and_then(Value::as_str)
        .filter(|id| {
            !id.is_empty()
                && id.len() <= MAX_MODEL_ID
                && id
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"/._:~-".contains(&byte))
        })
        .unwrap_or(asked.id)
        .to_owned()
}

/// Reads a decision reply to `request`: each question's probability, None where the model
/// refused, skipped it or answered another type. Keys Dexera did not ask are ignored.
pub fn read_decision(
    request: &DecisionRequest,
    status: u16,
    body: &[u8],
) -> Result<DecisionReply, ModelError> {
    let document = document(status, body)?;
    let Some(Value::Object(answers)) = document.get("answers") else {
        return Err(ModelError::Malformed);
    };
    let answers = request
        .questions
        .iter()
        .map(|question| {
            let probability = answers
                .get(&question.key)
                .filter(|answer| answer.get("type").and_then(Value::as_str) == Some("noul"))
                .and_then(|answer| answer.get("noul"))
                .and_then(Value::as_f64)
                .filter(|probability| (0.0..=1.0).contains(probability));
            (question.key.clone(), probability)
        })
        .collect();
    Ok(DecisionReply {
        model: model(&document, request.model),
        answers,
    })
}

/// Reads a chat completion to `request`: the first choice's message, which must have ended on its
/// own (a reply cut at `max_tokens` is malformed) and hold text.
pub fn read_completion(
    request: &CompletionRequest,
    status: u16,
    body: &[u8],
) -> Result<CompletionReply, ModelError> {
    let document = document(status, body)?;
    let choice = document
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|choices| choices.first())
        .ok_or(ModelError::Malformed)?;
    match choice.get("finish_reason").and_then(Value::as_str) {
        Some("stop") | None => {}
        Some("content_filter") => return Err(ModelError::Rejected(403)),
        Some(_) => return Err(ModelError::Malformed),
    }
    let content = choice
        .get("message")
        .and_then(|message| message.get("content"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|content| !content.is_empty() && content.len() <= MAX_CONTENT_BYTES)
        .ok_or(ModelError::Malformed)?;
    Ok(CompletionReply {
        model: model(
            &document,
            *request.role.models().first().ok_or(ModelError::Refused)?,
        ),
        content: content.to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::{Question, models};

    fn decision(data: DataUse) -> DecisionRequest {
        DecisionRequest {
            role: Role::Classifier,
            model: models::DECIDER,
            data,
            state: r#"{"headline":"Fed holds rates"}"#.to_owned(),
            questions: vec![
                Question {
                    key: "category_central_banks".to_owned(),
                    instructions: "Is it about central banks?".to_owned(),
                },
                Question {
                    key: "market_btc".to_owned(),
                    instructions: "Is it about Bitcoin?".to_owned(),
                },
            ],
        }
    }

    fn completion(data: DataUse) -> CompletionRequest {
        CompletionRequest {
            role: Role::Rewriter,
            data,
            system: "Write a headline.",
            user: "{}".to_owned(),
            schema_name: "brief",
            schema: r#"{"type":"object"}"#,
            max_tokens: 400,
        }
    }

    fn json(body: &str) -> Value {
        serde_json::from_str(body).unwrap()
    }

    #[test]
    fn a_decision_body_asks_noul_questions_at_no_price() {
        let body = json(&decision_body(&decision(DataUse::Public)).unwrap());
        assert_eq!(body["model"], models::DECIDER.id);
        assert_eq!(
            body["questions"]["market_btc"]["type"], "noul",
            "each question is a probability"
        );
        assert_eq!(body["provider"]["max_price"]["completion"], 0);
        assert_eq!(body["provider"]["require_parameters"], true);
        assert!(body["provider"].get("data_collection").is_none());
    }

    #[test]
    fn a_sources_text_routes_to_free_endpoints_at_no_price() {
        let body = json(&decision_body(&decision(DataUse::Licensed)).unwrap());
        assert!(body["provider"].get("data_collection").is_none());
        assert_eq!(body["provider"]["max_price"]["prompt"], 0);
        let body = json(&completion_body(&completion(DataUse::Licensed)).unwrap());
        assert!(body["provider"].get("data_collection").is_none());
        assert_eq!(body["provider"]["max_price"]["completion"], 0);
        assert_eq!(body["models"][0], models::GEMMA.id);
        assert_eq!(body["models"][1], models::MUSE_EMBER.id);
        assert_eq!(body["response_format"]["json_schema"]["strict"], true);
        assert_eq!(body["plugins"][0]["id"], "response-healing");
    }

    #[test]
    fn personal_data_and_paid_fallbacks_are_refused_before_sending() {
        assert_eq!(
            decision_body(&decision(DataUse::Personal)),
            Err(ModelError::Refused),
            "the classifier never carries personal data"
        );
        let mut assistant = completion(DataUse::Personal);
        assistant.role = Role::Assistant;
        assert_eq!(completion_body(&assistant), Err(ModelError::Refused));
        let mut outside = decision(DataUse::Public);
        outside.model = models::GEMMA;
        assert_eq!(
            decision_body(&outside),
            Err(ModelError::Refused),
            "a model outside the role's route"
        );
        let paid = Model {
            id: "openai/gpt-5",
            api: Api::Chat,
        };
        assert_eq!(
            check(
                Role::Rewriter,
                Api::Chat,
                DataUse::Public,
                &[models::GEMMA, paid]
            ),
            Err(ModelError::Refused),
            "a paid fallback in a free route"
        );
        assert_eq!(
            check(
                Role::Rewriter,
                Api::Decisions,
                DataUse::Public,
                &[models::GEMMA]
            ),
            Err(ModelError::Refused),
            "another API"
        );
        assert_eq!(
            check(Role::Assistant, Api::Chat, DataUse::Public, &[]),
            Err(ModelError::Refused)
        );
        let mut bad_key = decision(DataUse::Public);
        bad_key.questions[0].key = "has space".to_owned();
        assert_eq!(decision_body(&bad_key), Err(ModelError::Refused));
    }

    #[test]
    fn decision_answers_are_checked() {
        let request = decision(DataUse::Public);
        let reply = read_decision(
            &request,
            200,
            br#"{"model":"perplexity/pplx-decider-v1.3","answers":{
                "category_central_banks":{"type":"noul","noul":0.93},
                "market_btc":{"type":"refusal"},
                "extra":{"type":"noul","noul":1}}}"#,
        )
        .unwrap();
        assert_eq!(reply.model, "perplexity/pplx-decider-v1.3");
        let unnamed =
            read_decision(&request, 200, br#"{"model":"bad model\nid","answers":{}}"#).unwrap();
        assert_eq!(
            unnamed.model,
            models::DECIDER.id,
            "an implausible id is the one asked"
        );
        assert_eq!(reply.probability("category_central_banks"), Some(0.93));
        assert_eq!(reply.probability("market_btc"), None);
        assert_eq!(reply.answers.len(), 2);
        let out_of_range = read_decision(
            &request,
            200,
            br#"{"answers":{"market_btc":{"type":"noul","noul":3}}}"#,
        )
        .unwrap();
        assert_eq!(out_of_range.probability("market_btc"), None);
        assert_eq!(
            read_decision(&request, 200, b"not json"),
            Err(ModelError::Malformed)
        );
        assert_eq!(
            read_decision(&request, 200, br#"{"answers":[]}"#),
            Err(ModelError::Malformed)
        );
    }

    #[test]
    fn errors_are_read_from_the_status_and_from_a_200() {
        assert_eq!(
            read_completion(&completion(DataUse::Public), 429, b""),
            Err(ModelError::RateLimited)
        );
        assert_eq!(
            read_completion(&completion(DataUse::Public), 502, b""),
            Err(ModelError::Rejected(502))
        );
        assert_eq!(
            read_completion(
                &completion(DataUse::Public),
                200,
                br#"{"error":{"code":429,"message":"Rate limit exceeded"}}"#
            ),
            Err(ModelError::RateLimited)
        );
        assert_eq!(
            read_completion(
                &completion(DataUse::Public),
                200,
                &vec![b' '; MAX_REPLY_BYTES + 1]
            ),
            Err(ModelError::Malformed)
        );
    }

    #[test]
    fn a_completion_must_end_on_its_own_with_text() {
        let reply = read_completion(
            &completion(DataUse::Public),
            200,
            br#"{"model":"google/gemma-4-31b-it:free","choices":[{"finish_reason":"stop",
                "message":{"role":"assistant","content":" {\"headline\":\"x\"} "}}]}"#,
        )
        .unwrap();
        assert_eq!(reply.model, models::GEMMA.id);
        assert_eq!(reply.content, r#"{"headline":"x"}"#);
        assert_eq!(
            read_completion(
                &completion(DataUse::Public),
                200,
                br#"{"choices":[{"finish_reason":"length","message":{"content":"{"}}]}"#
            ),
            Err(ModelError::Malformed)
        );
        assert_eq!(
            read_completion(
                &completion(DataUse::Public),
                200,
                br#"{"choices":[{"finish_reason":"stop","message":{"content":""}}]}"#
            ),
            Err(ModelError::Malformed)
        );
        assert_eq!(
            read_completion(&completion(DataUse::Public), 200, br#"{"choices":[]}"#),
            Err(ModelError::Malformed)
        );
    }
}
