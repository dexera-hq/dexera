SELECT id, owner_id, instrument, metric, condition, level, frequency, expires_at, message,
  status, side, trigger_count, last_triggered_at, last_value, revision, created_at, updated_at
FROM alerts WHERE owner_id = ?1
