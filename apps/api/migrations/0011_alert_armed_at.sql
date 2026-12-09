-- When the person last armed each alert: created, edited or restarted it (ADR 0023). The per-minute
-- job reads the minute's high and low only for alerts armed before that minute opened, so prices
-- from before the person set an alert never fire it. `updated_at` cannot say this: the job's own
-- writes move it. Alerts armed before this migration have none, and count as armed long ago.
ALTER TABLE alerts ADD COLUMN armed_at INTEGER;

-- The job's reads (ADR 0023). It groups the armed alerts by market, metric and side from the first
-- index alone, then reads only the alerts whose state may change this minute: those whose level a
-- market's minute reached on the side they could cross to, those with no side yet and those past
-- their expiry. A quiet minute reads no alert row.
CREATE INDEX alerts_armed ON alerts (status, instrument, metric, side, level);
CREATE INDEX alerts_unsided ON alerts (status) WHERE side IS NULL;
CREATE INDEX alerts_expiring ON alerts (status, expires_at) WHERE expires_at IS NOT NULL;
