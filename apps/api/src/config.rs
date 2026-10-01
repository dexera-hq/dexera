use std::{env, error::Error, fmt, net::IpAddr, net::SocketAddr};

/// Bind configuration only. External service configuration belongs to its future adapter.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ApiConfig {
    pub host: IpAddr,
    pub port: u16,
}

impl ApiConfig {
    pub fn from_env() -> Result<Self, ConfigError> {
        let host = read_variable("DEXERA_API_HOST")?;
        let port = read_variable("DEXERA_API_PORT")?;
        Self::from_values(host.as_deref(), port.as_deref())
    }

    /// Parse explicit inputs without changing the process environment.
    pub fn from_values(host: Option<&str>, port: Option<&str>) -> Result<Self, ConfigError> {
        let host = host
            .unwrap_or("127.0.0.1")
            .parse()
            .map_err(|_| ConfigError("DEXERA_API_HOST must be an IPv4 or IPv6 address"))?;
        let port = port
            .unwrap_or("4000")
            .parse::<u16>()
            .ok()
            .filter(|port| *port != 0)
            .ok_or(ConfigError(
                "DEXERA_API_PORT must be an integer from 1 to 65535",
            ))?;
        Ok(Self { host, port })
    }

    pub fn socket_addr(self) -> SocketAddr {
        SocketAddr::new(self.host, self.port)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ConfigError(&'static str);

impl fmt::Display for ConfigError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.0)
    }
}

impl Error for ConfigError {}

fn read_variable(name: &'static str) -> Result<Option<String>, ConfigError> {
    match env::var(name) {
        Ok(value) => Ok(Some(value)),
        Err(env::VarError::NotPresent) => Ok(None),
        Err(env::VarError::NotUnicode(_)) => Err(ConfigError(
            "API environment variables must contain valid Unicode",
        )),
    }
}
