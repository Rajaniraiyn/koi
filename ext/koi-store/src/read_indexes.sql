CREATE TABLE prompts (
    scope TEXT NOT NULL,
    session_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    id TEXT NOT NULL,
    preview TEXT NOT NULL CHECK (length(preview) <= 240),
    PRIMARY KEY (scope, session_id, ordinal),
    FOREIGN KEY (scope, session_id, ordinal) REFERENCES messages(scope, session_id, ordinal) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

-- Reads the text parts of a single prompt without sending attachment bodies to JS.
-- The trim characters match ECMAScript's String.trim().
CREATE VIEW prompt_text AS
SELECT scope, session_id, ordinal,
       trim(COALESCE((
           SELECT group_concat(value ->> '$.text', char(10, 10) ORDER BY key)
           FROM (
               SELECT key, CASE WHEN type = 'object' THEN value END AS value
               FROM json_each(CASE WHEN json_valid(messages.payload) THEN messages.payload END, '$.parts')
           )
           WHERE value ->> '$.type' = 'text'
             AND json_type(value, '$.text') = 'text'
             AND json_type(value, '$.providerMetadata.koi.parentToolCallId') IS NOT 'text'
       ), ''), char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196,
                    8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)) AS text
FROM messages;

INSERT INTO prompts (scope, session_id, ordinal, id, preview)
SELECT scope, session_id, ordinal, id, substr((
    SELECT text FROM prompt_text
    WHERE prompt_text.scope = messages.scope
      AND prompt_text.session_id = messages.session_id
      AND prompt_text.ordinal = messages.ordinal
), 1, 240)
FROM messages
WHERE CASE WHEN json_valid(payload) THEN payload ->> '$.role' END = 'user';

CREATE TABLE message_usage (
    scope TEXT NOT NULL,
    session_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    harness TEXT,
    model TEXT,
    input_tokens REAL,
    output_tokens REAL,
    total_tokens REAL,
    cache_read_tokens REAL,
    cache_write_tokens REAL,
    reasoning_tokens REAL,
    cost_usd REAL,
    PRIMARY KEY (scope, session_id, ordinal),
    FOREIGN KEY (scope, session_id, ordinal) REFERENCES messages(scope, session_id, ordinal) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

INSERT INTO message_usage
SELECT scope, session_id, ordinal, harness, model, input_tokens, output_tokens,
       COALESCE(total_tokens, CASE WHEN input_tokens IS NOT NULL OR output_tokens IS NOT NULL
                                  THEN COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0) END),
       cache_read_tokens, cache_write_tokens, reasoning_tokens, cost_usd
FROM (
    SELECT scope, session_id, ordinal,
           payload ->> '$.metadata.harness' AS harness,
           COALESCE(payload ->> '$.metadata.reportedModel', payload ->> '$.metadata.model',
                    payload ->> '$.metadata.requestedModel') AS model,
           payload ->> '$.metadata.usage.inputTokens' AS input_tokens,
           payload ->> '$.metadata.usage.outputTokens' AS output_tokens,
           payload ->> '$.metadata.usage.totalTokens' AS total_tokens,
           payload ->> '$.metadata.usage.inputTokenDetails.cacheReadTokens' AS cache_read_tokens,
           payload ->> '$.metadata.usage.inputTokenDetails.cacheWriteTokens' AS cache_write_tokens,
           payload ->> '$.metadata.usage.outputTokenDetails.reasoningTokens' AS reasoning_tokens,
           payload ->> '$.metadata.costUsd' AS cost_usd
    FROM (SELECT scope, session_id, ordinal, CASE WHEN json_valid(payload) THEN payload END AS payload FROM messages)
    WHERE payload ->> '$.role' = 'assistant'
)
WHERE input_tokens IS NOT NULL OR output_tokens IS NOT NULL OR total_tokens IS NOT NULL
   OR cache_read_tokens IS NOT NULL OR cache_write_tokens IS NOT NULL OR reasoning_tokens IS NOT NULL
   OR cost_usd IS NOT NULL;

PRAGMA user_version = 2;
