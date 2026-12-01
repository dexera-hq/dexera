//! Someone signed in, and what they do in chat.

use axum::{body::Body, http::Request};
use dexera_api::{auth::credentials::Username, moderation::PlatformRole, store::AccountId};
use serde_json::{Value, json};

use super::{LiveStream, TestApp};

pub const ROOMS: &str = "/v1/chat/rooms";

pub struct Person<'a> {
    app: &'a TestApp,
    pub name: String,
    pub token: String,
    pub id: AccountId,
}

impl<'a> Person<'a> {
    pub async fn new(app: &'a TestApp, name: &str) -> Self {
        let token = app.sign_up(&format!("{name}@example.com")).await;
        let name = Username::parse(&format!("{name:_<3}")).unwrap();
        Self {
            app,
            id: app.store.account_named(&name.key()).unwrap().id,
            name: name.as_str().to_owned(),
            token,
        }
    }

    pub async fn staff(app: &'a TestApp, name: &str, role: PlatformRole) -> Self {
        let person = Self::new(app, name).await;
        app.store.set_role(person.id, role);
        person
    }

    pub async fn send(&self, method: &str, path: &str, body: Option<Value>) -> (u16, Value) {
        self.app
            .authorized_json(method, path, &self.token, body)
            .await
    }

    pub async fn get(&self, path: &str) -> (u16, Value) {
        self.send("GET", path, None).await
    }

    pub async fn create(&self, name: &str, password: Option<&str>) -> String {
        let mut body = json!({ "name": name });
        if let Some(password) = password {
            body["password"] = json!(password);
        }
        let (status, room) = self.send("POST", ROOMS, Some(body)).await;
        assert_eq!(status, 201, "{room}");
        room["id"].as_str().unwrap().to_owned()
    }

    pub async fn join(&self, name: &str, password: &str) -> u16 {
        let body = json!({ "name": name, "password": password });
        self.send("POST", "/v1/chat/memberships", Some(body))
            .await
            .0
    }

    pub async fn say(&self, room: &str, body: &str) -> (u16, Value) {
        let path = format!("{ROOMS}/{room}/messages");
        self.send("POST", &path, Some(json!({ "body": body })))
            .await
    }

    pub async fn act(&self, room: &str, to: &Person<'_>, action: &str) -> (u16, Value) {
        let mut body = json!({ "action": action });
        if action == "time_out" {
            body["minutes"] = json!(10);
        }
        let path = format!("{ROOMS}/{room}/people/{}/actions", to.id);
        self.send("POST", &path, Some(body)).await
    }

    pub async fn unsay(&self, room: &str, message: &Value) -> (u16, Value) {
        let path = format!("{ROOMS}/{room}/messages/{}/removal", message["id"]);
        self.send("POST", &path, Some(json!({ "reason": "spam" })))
            .await
    }

    pub async fn reads(&self, room: &str) -> u16 {
        self.get(&format!("{ROOMS}/{room}/messages")).await.0
    }

    pub async fn rooms(&self) -> Vec<Value> {
        self.get(ROOMS).await.1["rooms"].as_array().unwrap().clone()
    }

    pub async fn platform(&self, to: &Person<'_>, body: Value) -> (u16, Value) {
        let path = format!("/v1/moderation/people/{}/actions", to.id);
        self.send("POST", &path, Some(body)).await
    }

    pub async fn stream(&self, room: &str, after: i64) -> LiveStream {
        let response = self
            .app
            .send(
                Request::get(format!("{ROOMS}/{room}/stream?after={after}"))
                    .header("authorization", format!("Bearer {}", self.token))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await;
        assert_eq!(response.status(), 200);
        LiveStream::new(response)
    }

    pub async fn mentions(&self) -> usize {
        let (_, page) = self.get("/v1/notifications").await;
        page["notifications"].as_array().unwrap().len()
    }
}

pub fn code(answer: &(u16, Value)) -> &str {
    answer.1["error"]["code"].as_str().unwrap_or_default()
}
