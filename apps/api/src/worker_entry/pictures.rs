//! Profile pictures: R2 storage, and the fetch of simulated people's.

use std::time::Duration;

use async_trait::async_trait;
use futures_util::future::{Either, select};
use worker::{
    Bucket, Delay, Fetch, HttpMetadata,
    send::{IntoSendFuture, SendWrapper},
};

use crate::{
    avatar::{image::AvatarImage, store::PictureStore},
    mock::chat::PictureSource,
    store::{AvatarId, StoreError, StoreResult},
};

/// Simulated people's pictures are small; a slow one is tried again later.
const PICTURE_TIMEOUT: Duration = Duration::from_millis(1_500);

/// R2 adapter for profile pictures, stored under `avatars/<id>` with their content type.
pub(super) struct R2Pictures(pub(super) SendWrapper<Bucket>);

fn picture_key(id: AvatarId) -> String {
    format!("avatars/{id}")
}

fn r2_failed(operation: &'static str) -> impl Fn(worker::Error) -> StoreError {
    move |_| {
        tracing::error!(operation, "r2_failed");
        StoreError
    }
}

#[async_trait]
impl PictureStore for R2Pictures {
    async fn put(&self, id: AvatarId, image: &AvatarImage) -> StoreResult<()> {
        let bucket = &self.0;
        async move {
            bucket
                .put(picture_key(id), image.bytes.clone())
                .http_metadata(HttpMetadata {
                    content_type: Some(image.kind.as_str().to_owned()),
                    ..HttpMetadata::default()
                })
                .execute()
                .await
                .map(drop)
                .map_err(r2_failed("put_picture"))
        }
        .into_send()
        .await
    }

    async fn get(&self, id: AvatarId) -> StoreResult<Option<Vec<u8>>> {
        let bucket = &self.0;
        async move {
            let Some(object) = bucket
                .get(picture_key(id))
                .execute()
                .await
                .map_err(r2_failed("get_picture"))?
            else {
                return Ok(None);
            };
            let body = object.body().ok_or_else(|| {
                tracing::error!(operation = "get_picture", "r2_body_missing");
                StoreError
            })?;
            body.bytes()
                .await
                .map(Some)
                .map_err(r2_failed("read_picture"))
        }
        .into_send()
        .await
    }

    async fn delete(&self, id: AvatarId) -> StoreResult<()> {
        let bucket = &self.0;
        async move {
            bucket
                .delete(picture_key(id))
                .await
                .map_err(r2_failed("delete_picture"))
        }
        .into_send()
        .await
    }
}

/// Fetches simulated people's pictures over HTTPS. The URLs are the simulation's constants,
/// never a request's input; the bytes are checked as any upload before they are stored.
pub(super) struct WebPictures;

#[async_trait]
impl PictureSource for WebPictures {
    async fn fetch(&self, url: &str) -> Option<Vec<u8>> {
        let url = url.to_owned();
        async move {
            let request = async {
                let mut response = Fetch::Url(url.parse().ok()?).send().await.ok()?;
                if response.status_code() != 200 {
                    return None;
                }
                response.bytes().await.ok()
            };
            let request = std::pin::pin!(request);
            let timeout = std::pin::pin!(Delay::from(PICTURE_TIMEOUT));
            match select(request, timeout).await {
                Either::Left((bytes, _)) => bytes,
                Either::Right(_) => None,
            }
        }
        .into_send()
        .await
    }
}
