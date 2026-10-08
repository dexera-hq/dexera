use axum::{Json, extract::State, http::StatusCode};
use serde::Serialize;
use utoipa::ToSchema;

use crate::AppState;

#[derive(Debug, Serialize, ToSchema)]
pub struct HealthResponse {
    #[schema(inline)]
    status: HealthStatus,
    #[schema(inline)]
    service: ApiService,
}

#[derive(Debug, Serialize, ToSchema)]
enum HealthStatus {
    #[serde(rename = "ok")]
    Ok,
    #[serde(rename = "unavailable")]
    Unavailable,
}

#[derive(Debug, Serialize, ToSchema)]
enum ApiService {
    #[serde(rename = "dexera-api")]
    DexeraApi,
}

fn health(status: HealthStatus) -> Json<HealthResponse> {
    Json(HealthResponse {
        status,
        service: ApiService::DexeraApi,
    })
}

/// Confirms that this API can answer HTTP requests. It checks no dependencies.
#[utoipa::path(
    get,
    path = "/healthz",
    tag = "infrastructure",
    responses((
        status = 200,
        description = "The API is alive",
        body = HealthResponse,
        headers(("x-request-id" = String, description = "Canonical UUID for request correlation"))
    ))
)]
pub async fn liveness() -> Json<HealthResponse> {
    health(HealthStatus::Ok)
}

/// Confirms that auth configuration is valid and the database answers a query.
#[utoipa::path(
    get,
    path = "/readyz",
    tag = "infrastructure",
    responses(
        (
            status = 200,
            description = "Configuration is valid and the database is reachable",
            body = HealthResponse,
            headers(("x-request-id" = String, description = "Canonical UUID for request correlation"))
        ),
        (
            status = 503,
            description = "Configuration is missing or the database is unreachable",
            body = HealthResponse
        )
    )
)]
pub async fn readiness(State(state): State<AppState>) -> (StatusCode, Json<HealthResponse>) {
    let ready = match state.services() {
        Ok(services) => services.store.ping().await.is_ok(),
        Err(_) => false,
    };
    if ready {
        (StatusCode::OK, health(HealthStatus::Ok))
    } else {
        tracing::warn!("api_not_ready");
        (
            StatusCode::SERVICE_UNAVAILABLE,
            health(HealthStatus::Unavailable),
        )
    }
}
