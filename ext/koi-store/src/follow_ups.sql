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

PRAGMA user_version = 3;
