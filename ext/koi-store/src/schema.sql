-- The whole schema, made at once in an empty database. Koi keeps no migrations: a database of another version is
-- emptied and made anew (`StoreConnection::configure`).

CREATE TABLE sessions (
    scope TEXT NOT NULL,
    id TEXT NOT NULL,
    workspace TEXT NOT NULL,
    updated INTEGER NOT NULL,
    payload_bytes INTEGER GENERATED ALWAYS AS (length(CAST(payload AS BLOB))) STORED,
    payload TEXT NOT NULL,
    -- What a list shows, written with the transcript (`save`), so no list parses a message: the transcript's length, its
    -- prompts, the lines of the last prompt and the last reply, when the transcript last grew, and the asks waiting.
    message_count INTEGER NOT NULL DEFAULT 0,
    prompt_count INTEGER NOT NULL DEFAULT 0,
    last_prompt TEXT NOT NULL DEFAULT '',
    last_reply TEXT NOT NULL DEFAULT '',
    last_activity INTEGER NOT NULL DEFAULT 0,
    pending INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (scope, id)
) STRICT, WITHOUT ROWID;

CREATE INDEX sessions_recent ON sessions (scope, updated DESC, id DESC);
CREATE INDEX workspace_sessions_recent ON sessions (scope, workspace, updated DESC, id DESC);

-- Payloads vary in size. A rowid table packs them separately from the narrow cursor indexes.
CREATE TABLE messages (
    scope TEXT NOT NULL,
    session_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    id TEXT NOT NULL,
    payload_bytes INTEGER GENERATED ALWAYS AS (length(CAST(payload AS BLOB))) STORED,
    payload TEXT NOT NULL,
    -- Asks in the message waiting on the user (an approval, a question).
    pending INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (scope, session_id, ordinal),
    UNIQUE (scope, session_id, id),
    FOREIGN KEY (scope, session_id) REFERENCES sessions(scope, id) ON DELETE CASCADE
) STRICT;

CREATE INDEX messages_pending ON messages (scope, session_id) WHERE pending > 0;

-- A tool body over 32 KiB is not in its message's payload, which keeps a preview and `body: { bytes }` in its place: the
-- whole `output` (JSON) is here, by the part's place in the message. A page of messages never reads these.
CREATE TABLE part_bodies (
    scope TEXT NOT NULL,
    session_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    part INTEGER NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (scope, session_id, ordinal, part),
    FOREIGN KEY (scope, session_id) REFERENCES sessions(scope, id) ON DELETE CASCADE
) STRICT;

-- The text of each part of a message that holds some, in full (a tool's whole body, not its preview): what a search scans.
-- Archiving a session keeps these, so its transcript stays searchable while compressed.
CREATE TABLE message_text (
    scope TEXT NOT NULL,
    session_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    part INTEGER NOT NULL,
    role TEXT NOT NULL,
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    PRIMARY KEY (scope, session_id, ordinal, part),
    FOREIGN KEY (scope, session_id) REFERENCES sessions(scope, id) ON DELETE CASCADE
) STRICT;

-- Prompt previews and usage belong to the session, not to the message rows: an archived session's messages are one
-- compressed blob (`archives`), and its prompts and usage still count. A rewrite of a transcript's suffix removes them
-- with the messages it replaces (`save_writing`).
CREATE TABLE prompts (
    scope TEXT NOT NULL,
    session_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    id TEXT NOT NULL,
    preview TEXT NOT NULL CHECK (length(preview) <= 240),
    PRIMARY KEY (scope, session_id, ordinal),
    FOREIGN KEY (scope, session_id) REFERENCES sessions(scope, id) ON DELETE CASCADE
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
    day INTEGER,
    PRIMARY KEY (scope, session_id, ordinal),
    FOREIGN KEY (scope, session_id) REFERENCES sessions(scope, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

CREATE INDEX usage_by_day ON message_usage(scope, day) WHERE day IS NOT NULL;

CREATE TABLE follow_ups (
    scope TEXT NOT NULL,
    session_id TEXT NOT NULL,
    id TEXT NOT NULL,
    position INTEGER NOT NULL CHECK (position >= 0),
    text TEXT NOT NULL,
    images INTEGER NOT NULL CHECK (images >= 0),
    note TEXT,
    PRIMARY KEY (scope, session_id, id),
    FOREIGN KEY (scope, session_id) REFERENCES sessions(scope, id) ON DELETE CASCADE
) STRICT;

CREATE INDEX follow_ups_order ON follow_ups (scope, session_id, position, id);

CREATE TABLE follow_up_payloads (
    scope TEXT NOT NULL,
    session_id TEXT NOT NULL,
    id TEXT NOT NULL,
    payload_bytes INTEGER GENERATED ALWAYS AS (length(CAST(files AS BLOB))) STORED,
    files TEXT NOT NULL,
    PRIMARY KEY (scope, session_id, id),
    FOREIGN KEY (scope, session_id, id) REFERENCES follow_ups(scope, session_id, id) ON DELETE CASCADE
) STRICT;

-- An archived session's cold data: its messages and what the host kept beside them (`extra`: terminal tails), as one
-- zstd frame. While a row is here the session has no rows in `messages`.
CREATE TABLE archives (
    scope TEXT NOT NULL,
    session_id TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    blob BLOB NOT NULL,
    PRIMARY KEY (scope, session_id),
    FOREIGN KEY (scope, session_id) REFERENCES sessions(scope, id) ON DELETE CASCADE
) STRICT;

-- Small structured records a host keeps that are not transcripts (a delegation ledger), by kind, in the order first
-- written (rowid: an update keeps it).
CREATE TABLE records (
    scope TEXT NOT NULL,
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (scope, kind, id)
) STRICT;

PRAGMA user_version = 6;
