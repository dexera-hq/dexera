use std::{net::IpAddr, process::Command};

use dexera_api::config::ApiConfig;

#[test]
fn configuration_defaults_to_loopback_and_accepts_explicit_addresses() {
    let default = ApiConfig::from_values(None, None).unwrap();
    assert_eq!(default.host, "127.0.0.1".parse::<IpAddr>().unwrap());
    assert_eq!(default.port, 4000);
    assert_eq!(
        ApiConfig::from_values(Some("::1"), Some("4201"))
            .unwrap()
            .socket_addr()
            .to_string(),
        "[::1]:4201"
    );
}

#[test]
fn invalid_configuration_is_rejected_without_echoing_values() {
    for host in ["", "localhost", "private-hostname", "127.0.0.999"] {
        let error = ApiConfig::from_values(Some(host), None).unwrap_err();
        assert_eq!(
            error.to_string(),
            "DEXERA_API_HOST must be an IPv4 or IPv6 address"
        );
    }
    for port in ["", "0", "65536", "-1", "private-port", " 4000"] {
        let error = ApiConfig::from_values(None, Some(port)).unwrap_err();
        assert_eq!(
            error.to_string(),
            "DEXERA_API_PORT must be an integer from 1 to 65535"
        );
    }
}

#[test]
fn invalid_environment_prevents_server_startup() {
    let output = Command::new(env!("CARGO_BIN_EXE_dexera-api"))
        .env("DEXERA_API_HOST", "private-invalid-host")
        .env("DEXERA_API_PORT", "4000")
        .output()
        .unwrap();
    assert!(!output.status.success());
    let stderr = String::from_utf8(output.stderr).unwrap();
    assert!(!stderr.contains("private-invalid-host"));
    let event: serde_json::Value = serde_json::from_str(stderr.trim()).unwrap();
    assert_eq!(event["fields"]["message"], "api_stopped_with_error");
    assert_eq!(
        event["fields"]["error"],
        "DEXERA_API_HOST must be an IPv4 or IPv6 address"
    );
}
