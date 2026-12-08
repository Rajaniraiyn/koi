ALTER TABLE message_usage ADD COLUMN day INTEGER;

-- Older completions can be dated using their preceding prompt and elapsed time.
UPDATE message_usage AS usage
SET day = CAST(COALESCE(
    reply.payload ->> '$.metadata.completedAt',
    (SELECT prompt.payload ->> '$.metadata.createdAt'
     FROM prompts p JOIN messages prompt USING (scope, session_id, ordinal)
     WHERE p.scope = usage.scope AND p.session_id = usage.session_id AND p.ordinal < usage.ordinal
     ORDER BY p.ordinal DESC LIMIT 1)
        + COALESCE(reply.payload ->> '$.metadata.durationMs', 0)
) / 86400000 AS INTEGER)
FROM messages reply
WHERE reply.scope = usage.scope AND reply.session_id = usage.session_id AND reply.ordinal = usage.ordinal;

CREATE INDEX usage_by_day ON message_usage(scope, day) WHERE day IS NOT NULL;

PRAGMA user_version = 4;
