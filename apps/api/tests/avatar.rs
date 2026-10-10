mod support;

use axum::{body::Body, http::Request};
use base64::{Engine, engine::general_purpose::STANDARD};
use dexera_api::avatar::MAX_AVATAR_BYTES;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use support::TestApp;

const AVATAR: &str = "/v1/account/avatar";

fn png() -> Vec<u8> {
    [b"\x89PNG\r\n\x1a\n".as_slice(), b"rest of the image"].concat()
}

async fn upload(app: &TestApp, token: &str, image: &[u8]) -> (u16, Value) {
    app.authorized_json(
        "PUT",
        AVATAR,
        token,
        Some(json!({ "image": STANDARD.encode(image) })),
    )
    .await
}

async fn fetch(app: &TestApp, token: Option<&str>, avatar: &str) -> axum::http::Response<Body> {
    let mut request = Request::get(format!("/v1/avatars/{avatar}"));
    if let Some(token) = token {
        request = request.header("authorization", format!("Bearer {token}"));
    }
    app.send(request.body(Body::empty()).unwrap()).await
}

#[tokio::test]
async fn pictures_show_beside_messages_and_are_served_as_images_only() {
    let app = TestApp::new();
    let ada = app.sign_up("ada@example.com").await;
    let bob = app.sign_up("bob@example.com").await;
    let (_, room) = app
        .authorized_json(
            "POST",
            "/v1/chat/rooms",
            &ada,
            Some(json!({ "name": "Picture room" })),
        )
        .await;
    let messages = format!("/v1/chat/rooms/{}/messages", room["id"].as_str().unwrap());
    let say = |body: &'static str| {
        app.authorized_json("POST", &messages, &ada, Some(json!({ "body": body })))
    };
    say("before the picture").await;

    let (status, saved) = upload(&app, &ada, &png()).await;
    assert_eq!(status, 200);
    let avatar = saved["avatar"].as_str().unwrap().to_owned();
    assert_eq!(app.pictures.len(), 1);

    // The account, and every message by it including older ones, show the picture.
    let (_, session) = app
        .authorized_json("GET", "/v1/auth/session", &ada, None)
        .await;
    assert_eq!(session["account"]["avatar"], avatar);
    let (_, page) = app.authorized_json("GET", &messages, &bob, None).await;
    assert_eq!(page["messages"][0]["author"]["avatar"], avatar);
    let (_, posted) = say("after").await;
    assert_eq!(posted["author"]["avatar"], avatar);

    // Anyone signed in can load it, as the image type its bytes show, and nothing else.
    let response = fetch(&app, Some(&bob), &avatar).await;
    assert_eq!(response.status(), 200);
    let headers = response.headers();
    assert_eq!(headers["content-type"], "image/png");
    assert_eq!(headers["x-content-type-options"], "nosniff");
    assert!(
        headers["content-security-policy"]
            .to_str()
            .unwrap()
            .contains("sandbox")
    );
    assert!(
        headers["cache-control"]
            .to_str()
            .unwrap()
            .contains("immutable")
    );
    let body = response.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(body.as_ref(), png().as_slice());
    assert_eq!(fetch(&app, None, &avatar).await.status(), 401);

    // Only small PNG, JPEG and WebP images are accepted; an SVG could carry script.
    for image in [
        b"<svg xmlns=\"http://www.w3.org/2000/svg\"><script/></svg>".to_vec(),
        vec![0xff; MAX_AVATAR_BYTES + 1],
        Vec::new(),
    ] {
        let (status, body) = upload(&app, &ada, &image).await;
        assert_eq!(status, 400);
        assert_eq!(body["error"]["code"], "invalid_avatar");
    }
    let (status, _) = app
        .authorized_json("PUT", AVATAR, &ada, Some(json!({ "image": "%%%" })))
        .await;
    assert_eq!(status, 400);
    assert_eq!(app.pictures.len(), 1);

    // A new picture gets a new id and the old object is deleted; removing it leaves none.
    let jpeg = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3];
    let (_, replaced) = upload(&app, &ada, &jpeg).await;
    assert_ne!(replaced["avatar"], avatar);
    assert_eq!(app.pictures.len(), 1);
    assert_eq!(fetch(&app, Some(&bob), &avatar).await.status(), 404);
    let (status, _) = app.authorized_json("DELETE", AVATAR, &ada, None).await;
    assert_eq!(status, 204);
    assert!(app.pictures.is_empty());
    let (_, page) = app.authorized_json("GET", &messages, &bob, None).await;
    assert!(page["messages"][0]["author"].get("avatar").is_none());
    assert_eq!(fetch(&app, Some(&bob), "not-an-id").await.status(), 404);
}

#[tokio::test]
async fn outages_keep_the_account_and_its_pictures_consistent() {
    let app = TestApp::new();
    let ada = app.sign_up("ada@example.com").await;
    let (_, saved) = upload(&app, &ada, &png()).await;
    let avatar = saved["avatar"].as_str().unwrap().to_owned();

    // Picture storage down: nothing changes and the person is told.
    app.pictures.set_unavailable(true);
    let (status, body) = upload(&app, &ada, &png()).await;
    assert_eq!(status, 503);
    assert_eq!(
        body["error"]["message"],
        "Pictures are unavailable right now. Try again later."
    );
    assert_eq!(fetch(&app, Some(&ada), &avatar).await.status(), 503);
    app.pictures.set_unavailable(false);
    assert_eq!(fetch(&app, Some(&ada), &avatar).await.status(), 200);

    // A replaced picture whose object could not be deleted is still never served.
    app.pictures.set_deletes_failing(true);
    let (status, replaced) = upload(&app, &ada, &png()).await;
    assert_eq!(status, 200);
    assert_ne!(replaced["avatar"], avatar);
    assert_eq!(app.pictures.len(), 2);
    assert_eq!(fetch(&app, Some(&ada), &avatar).await.status(), 404);
}
