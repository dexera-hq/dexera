pub mod config;
mod health;
pub mod telemetry;

use axum::{Router, middleware, routing::get};
use utoipa::OpenApi;

pub fn router() -> Router {
    Router::new()
        .route("/healthz", get(health::liveness))
        .route("/readyz", get(health::readiness))
        .layer(middleware::from_fn(telemetry::request_context))
}

#[derive(OpenApi)]
#[openapi(
    info(
        title = "Dexera API",
        version = "0.1.0",
        description = "Infrastructure foundation only. No trading, authentication, persistence, or provider integration is implemented."
    ),
    paths(health::liveness, health::readiness),
    components(schemas(health::HealthResponse)),
    tags((name = "infrastructure", description = "Process health and readiness"))
)]
struct ApiDoc;

pub fn openapi() -> utoipa::openapi::OpenApi {
    let mut document = ApiDoc::openapi();
    // Utoipa derives an empty license from Cargo; licensing has not been chosen yet.
    document.info.license = None;
    document
}
