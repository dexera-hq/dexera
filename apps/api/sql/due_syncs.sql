SELECT s.synced_at AS synced_at, i.id AS id, i.coin AS coin, i.base AS base, i.name AS name,
  i.quote AS quote, i.kind AS kind, i.price_decimals AS price_decimals, i.venue AS venue,
  i.position AS position, i.listed AS listed, i.listed_at AS listed_at,
  i.low_volume_since AS low_volume_since, i.delisted_at AS delisted_at
FROM market_syncs AS s INDEXED BY market_syncs_due
JOIN market_instruments AS i ON i.id = s.instrument
WHERE s.interval = ?1 AND s.paused = 0 AND s.synced_at <= ?2 AND i.listed = 1
ORDER BY s.synced_at LIMIT ?3
