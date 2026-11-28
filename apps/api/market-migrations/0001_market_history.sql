-- Stored market data (`market::history`), in its own database (binding MARKET_DB). Times are
-- Unix milliseconds; enums are stored as their wire names.

-- Every market Dexera lists or once listed. `coin` is the provider's name for it. Listed markets
-- are ordered by `position`; a delisted one keeps its row, so its history stays readable, and
-- is listed again if it returns. `low_volume_since` counts down a thin spot market's last week.
CREATE TABLE market_instruments (
  id TEXT PRIMARY KEY,
  coin TEXT NOT NULL,
  base TEXT NOT NULL,
  name TEXT NOT NULL,
  quote TEXT NOT NULL,
  kind TEXT NOT NULL,
  price_decimals INTEGER NOT NULL,
  venue TEXT NOT NULL,
  position INTEGER NOT NULL,
  listed INTEGER NOT NULL,
  listed_at INTEGER NOT NULL,
  low_volume_since INTEGER,
  delisted_at INTEGER
);

-- Closed candles by instrument, interval label and open time. The ingester deletes 1m, 5m and
-- 15m candles after 90 days; longer intervals are kept.
CREATE TABLE market_candles (
  instrument TEXT NOT NULL,
  interval TEXT NOT NULL,
  time_ms INTEGER NOT NULL,
  open REAL NOT NULL,
  high REAL NOT NULL,
  low REAL NOT NULL,
  close REAL NOT NULL,
  volume REAL NOT NULL,
  PRIMARY KEY (instrument, interval, time_ms)
) WITHOUT ROWID;

-- When the ingester last copied each instrument and interval.
CREATE TABLE market_syncs (
  instrument TEXT NOT NULL,
  interval TEXT NOT NULL,
  synced_at INTEGER NOT NULL,
  PRIMARY KEY (instrument, interval)
) WITHOUT ROWID;
