//! Hyperliquid over the Worker's `fetch` and outbound WebSockets.

use std::time::Duration;

use async_trait::async_trait;
use futures_util::future::{Either, select};
use worker::{
    Delay, Fetch, Headers, Method, Request, RequestInit, RequestRedirect, send::IntoSendFuture,
    wasm_bindgen::JsValue,
};

use crate::{
    market::{
        ProviderError, hyperliquid,
        logo::{LOGO_CONTENT_TYPE, MAX_LOGO_BYTES},
    },
    wallets::venue::{MAX_REPLY_BYTES, VenueError, VenueTransport},
};

/// Hyperliquid's info endpoint answers in well under a second; a stuck read fails the request
/// rather than holding it.
const HYPERLIQUID_TIMEOUT: Duration = Duration::from_secs(8);

/// Pings an idle Hyperliquid WebSocket well inside the 60 seconds after which the server
/// closes a connection it has sent nothing on.
const HYPERLIQUID_PING: Duration = Duration::from_secs(30);

/// Reaches Hyperliquid with `fetch` and an outbound WebSocket.
pub(super) struct WorkerHyperliquid;

#[async_trait]
impl hyperliquid::Transport for WorkerHyperliquid {
    async fn info(&self, request: serde_json::Value) -> Result<serde_json::Value, ProviderError> {
        let read = async move {
            let headers = Headers::new();
            headers.set("Content-Type", "application/json")?;
            headers.set("User-Agent", "dexera-api")?;
            let mut init = RequestInit::new();
            init.with_method(Method::Post)
                .with_headers(headers)
                .with_body(Some(JsValue::from_str(&request.to_string())));
            let request = Request::new_with_init(hyperliquid::INFO_URL, &init)?;
            let mut response = Fetch::Request(request).send().await?;
            let status = response.status_code();
            if !(200..300).contains(&status) {
                return Ok(Err(status));
            }
            Ok::<_, worker::Error>(Ok(response.json::<serde_json::Value>().await?))
        };
        let outcome = async {
            let read = std::pin::pin!(read);
            let timeout = std::pin::pin!(Delay::from(HYPERLIQUID_TIMEOUT));
            match select(read, timeout).await {
                Either::Left((result, _)) => Some(result),
                Either::Right(_) => None,
            }
        }
        .into_send()
        .await;
        match outcome {
            Some(Ok(Ok(reply))) => Ok(reply),
            Some(Ok(Err(status))) => {
                tracing::error!(status, "hyperliquid_rejected");
                Err(ProviderError)
            }
            Some(Err(_)) => {
                tracing::error!("hyperliquid_unreachable");
                Err(ProviderError)
            }
            None => {
                tracing::error!("hyperliquid_timeout");
                Err(ProviderError)
            }
        }
    }

    async fn icon(&self, name: &str) -> Result<Option<Vec<u8>>, ProviderError> {
        let url = format!("{}{name}.svg", hyperliquid::ICONS_URL);
        let read = async move {
            let headers = Headers::new();
            headers.set("Accept", LOGO_CONTENT_TYPE)?;
            headers.set("User-Agent", "dexera-api")?;
            let mut init = RequestInit::new();
            init.with_headers(headers)
                .with_redirect(RequestRedirect::Manual);
            let request = Request::new_with_init(&url, &init)?;
            let mut response = Fetch::Request(request).send().await?;
            match response.status_code() {
                200 => {}
                403 | 404 => return Ok(Ok(None)),
                status => return Ok(Err(status)),
            }
            // A missing icon is answered with the app's page.
            let is_svg = response
                .headers()
                .get("Content-Type")?
                .is_some_and(|value| value.starts_with(LOGO_CONTENT_TYPE));
            let too_large = response
                .headers()
                .get("Content-Length")?
                .and_then(|length| length.parse::<usize>().ok())
                .is_some_and(|length| length > MAX_LOGO_BYTES);
            if !is_svg || too_large {
                return Ok(Ok(None));
            }
            let mut svg = Vec::new();
            let mut chunks = response.stream()?;
            while let Some(chunk) = futures_util::StreamExt::next(&mut chunks).await {
                svg.extend(chunk?);
                if svg.len() > MAX_LOGO_BYTES {
                    return Ok(Ok(None));
                }
            }
            Ok::<_, worker::Error>(Ok(Some(svg)))
        };
        let outcome = async {
            let read = std::pin::pin!(read);
            let timeout = std::pin::pin!(Delay::from(HYPERLIQUID_TIMEOUT));
            match select(read, timeout).await {
                Either::Left((result, _)) => Some(result),
                Either::Right(_) => None,
            }
        }
        .into_send()
        .await;
        match outcome {
            Some(Ok(Ok(icon))) => Ok(icon),
            Some(Ok(Err(status))) => {
                tracing::error!(status, "hyperliquid_icon_rejected");
                Err(ProviderError)
            }
            Some(Err(_)) => {
                tracing::error!("hyperliquid_icon_unreachable");
                Err(ProviderError)
            }
            None => {
                tracing::error!("hyperliquid_icon_timeout");
                Err(ProviderError)
            }
        }
    }

    fn subscribe(
        &self,
        subscriptions: Vec<serde_json::Value>,
    ) -> futures_util::stream::BoxStream<'static, Result<String, ProviderError>> {
        let (sender, receiver) = futures_channel::mpsc::unbounded();
        worker::wasm_bindgen_futures::spawn_local(relay_hyperliquid(subscriptions, sender));
        futures_util::StreamExt::boxed(receiver)
    }
}

/// Owns one Hyperliquid WebSocket for the request that opened it: subscribes, forwards each
/// text message to `sender` and pings while it is quiet. Closes the socket once the receiver
/// is dropped, and ends the receiver with an error when the socket fails or closes.
async fn relay_hyperliquid(
    subscriptions: Vec<serde_json::Value>,
    sender: futures_channel::mpsc::UnboundedSender<Result<String, ProviderError>>,
) {
    use futures_util::StreamExt;
    use worker::{WebSocket, WebsocketEvent};

    let open = async {
        let socket = WebSocket::connect(hyperliquid::WEBSOCKET_URL.parse()?).await?;
        socket.accept()?;
        for subscription in subscriptions {
            socket.send_with_str(
                serde_json::json!({ "method": "subscribe", "subscription": subscription })
                    .to_string(),
            )?;
        }
        Ok::<_, worker::Error>(socket)
    };
    let socket = match open.await {
        Ok(socket) => socket,
        Err(_) => {
            tracing::error!("hyperliquid_socket_unavailable");
            let _ = sender.unbounded_send(Err(ProviderError));
            return;
        }
    };
    let Ok(mut events) = socket.events() else {
        tracing::error!("hyperliquid_socket_unavailable");
        let _ = sender.unbounded_send(Err(ProviderError));
        let _ = socket.close(Some(1011), Some("unavailable"));
        return;
    };
    loop {
        let event = {
            let next = std::pin::pin!(events.next());
            let ping = std::pin::pin!(Delay::from(HYPERLIQUID_PING));
            match select(next, ping).await {
                Either::Left((event, _)) => Some(event),
                Either::Right(_) => None,
            }
        };
        let failed = match event {
            Some(Some(Ok(WebsocketEvent::Message(message)))) => match message.text() {
                Some(text) => {
                    if sender.unbounded_send(Ok(text)).is_err() {
                        break;
                    }
                    false
                }
                None => false,
            },
            Some(Some(Ok(WebsocketEvent::Close(_))) | None) => {
                tracing::error!("hyperliquid_socket_closed");
                true
            }
            Some(Some(Err(_))) => {
                tracing::error!("hyperliquid_socket_failed");
                true
            }
            None => sender.is_closed() || socket.send_with_str(hyperliquid::PING).is_err(),
        };
        if failed {
            let _ = sender.unbounded_send(Err(ProviderError));
            break;
        }
    }
    drop(events);
    let _ = socket.close(Some(1000), Some("done"));
}

#[async_trait]
impl VenueTransport for WorkerHyperliquid {
    async fn read(&self, request: serde_json::Value) -> Result<String, VenueError> {
        let read = async move {
            let headers = Headers::new();
            headers.set("Content-Type", "application/json")?;
            headers.set("User-Agent", "dexera-api")?;
            let mut init = RequestInit::new();
            init.with_method(Method::Post)
                .with_headers(headers)
                .with_body(Some(JsValue::from_str(&request.to_string())));
            let request = Request::new_with_init(hyperliquid::INFO_URL, &init)?;
            let mut response = Fetch::Request(request).send().await?;
            let status = response.status_code();
            if !(200..300).contains(&status) {
                return Ok(Err(status));
            }
            let mut body = Vec::new();
            let mut chunks = response.stream()?;
            while let Some(chunk) = futures_util::StreamExt::next(&mut chunks).await {
                body.extend(chunk?);
                if body.len() > MAX_REPLY_BYTES {
                    return Ok(Err(status));
                }
            }
            Ok::<_, worker::Error>(String::from_utf8(body).map_err(|_| status))
        };
        let outcome = async {
            let read = std::pin::pin!(read);
            let timeout = std::pin::pin!(Delay::from(HYPERLIQUID_TIMEOUT));
            match select(read, timeout).await {
                Either::Left((result, _)) => Some(result),
                Either::Right(_) => None,
            }
        }
        .into_send()
        .await;
        match outcome {
            Some(Ok(Ok(body))) => return Ok(body),
            Some(Ok(Err(status))) => tracing::error!(status, "wallet_venue_rejected"),
            Some(Err(_)) => tracing::error!("wallet_venue_unreachable"),
            None => tracing::error!("wallet_venue_timeout"),
        }
        Err(VenueError::Unavailable)
    }
}
