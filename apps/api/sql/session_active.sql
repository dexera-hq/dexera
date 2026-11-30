SELECT 1 AS ok FROM sessions WHERE token_digest = ?1 AND expires_at > ?2
