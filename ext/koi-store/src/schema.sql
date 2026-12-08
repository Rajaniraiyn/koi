CREATE TABLE sessions (
    scope TEXT NOT NULL,
    id TEXT NOT NULL,
    workspace TEXT NOT NULL,
    updated INTEGER NOT NULL,
    payload_bytes INTEGER GENERATED ALWAYS AS (length(CAST(payload AS BLOB))) STORED,
    payload TEXT NOT NULL,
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
    PRIMARY KEY (scope, session_id, ordinal),
    UNIQUE (scope, session_id, id),
    FOREIGN KEY (scope, session_id) REFERENCES sessions(scope, id) ON DELETE CASCADE
) STRICT;

PRAGMA user_version = 1;
