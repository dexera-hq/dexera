use axum::Json;
use serde::Serialize;
use utoipa::ToSchema;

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
}

#[derive(Debug, Serialize, ToSchema)]
enum ApiService {
    #[serde(rename = "dexera-api")]
    DexeraApi,
}

fn healthy() -> Json<HealthResponse> {
    Json(HealthResponse {
        status: HealthStatus::Ok,
        service: ApiService::DexeraApi,
    })
}

/// Confirms that this API process can answer HTTP requests.
#[utoipa::path(
    get,
    path = "/healthz",
    tag = "infrastructure",
    responses((
        status = 200,
        description = "The API process is alive",
        body = HealthResponse,
        headers(("x-request-id" = String, description = "Canonical UUID for request correlation"))
    ))
)]
pub async fn liveness() -> Json<HealthResponse> {
    healthy()
}

/// Confirms process readiness only: the foundation has no external dependencies.
/// Add explicit dependency checks when a database or provider becomes required.
#[utoipa::path(
    get,
    path = "/readyz",
    tag = "infrastructure",
    responses((
        status = 200,
        description = "The API can serve requests; no external dependencies are configured",
        body = HealthResponse,
        headers(("x-request-id" = String, description = "Canonical UUID for request correlation"))
    ))
)]
pub async fn readiness() -> Json<HealthResponse> {
    healthy()
}
