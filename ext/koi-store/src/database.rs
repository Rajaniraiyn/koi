use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

use nsh_core::prelude::JsError;
use rusqlite::{Connection, OptionalExtension, Row, Rows, TransactionBehavior, params};

use crate::{
    ArchiveSize, FollowUp, MessagePage, MessageUpdate, PromptPage, PromptSummary, SessionCursor, SessionFollowUp, SessionPage, StoredMessage, StoredRecord,
    StoredSession, UsageDay, UsageFilter, UsageModel, UsageOverview, UsageReport, UsageTotals,
};

const PAGE_BYTES: usize = 1024 * 1024;
const SESSION_BYTES: usize = 256 * 1024;
// Four existing 5 MB inline attachments are encoded as base64 in a message.
const MESSAGE_BYTES: usize = 32 * 1024 * 1024;
const BATCH_BYTES: usize = 64 * 1024 * 1024;
const MAX_PAGE_ROWS: u32 = 256;
const MAX_WRITE_ROWS: usize = 256;
const SCHEMA_VERSION: u32 = 5;
/// A kept record (a delegation task) is small: a transcript is never one.
const RECORD_BYTES: usize = 256 * 1024;
/// zstd's level for archives: slow to write, as an archive is written once and rarely read.
const ARCHIVE_LEVEL: i32 = 19;
const MAX_USAGE_MODELS: usize = 100;

const USAGE_TOTALS: &str = "COUNT(*), SUM(input_tokens), SUM(output_tokens), SUM(total_tokens),
    SUM(cache_read_tokens), SUM(cache_write_tokens), SUM(reasoning_tokens), SUM(cost_usd)";

fn failed(error: impl std::fmt::Display) -> JsError {
    JsError::Error(format!("session database: {error}"))
}

fn require_follow_up(changed: rusqlite::Result<usize>) -> Result<(), JsError> {
    if changed.map_err(failed)? == 1 { Ok(()) } else { Err(failed("that prompt is no longer queued")) }
}

#[derive(Clone)]
pub struct Database {
    path: Option<PathBuf>,
    connection: Arc<Mutex<Option<StoreConnection>>>,
}

impl Database {
    pub fn new(path: PathBuf) -> Self {
        Self { path: Some(path), connection: Arc::new(Mutex::new(None)) }
    }

    pub fn in_memory() -> Self {
        Self { path: None, connection: Arc::new(Mutex::new(None)) }
    }

    pub fn run<T>(&self, operation: impl FnOnce(&mut StoreConnection) -> Result<T, JsError>) -> Result<T, JsError> {
        let mut connection = self.connection.lock().map_err(|_| failed("connection lock was lost"))?;
        if connection.is_none() {
            let sqlite = match self.path.as_deref() {
                Some(path) => open_file(path)?,
                None => Connection::open_in_memory().map_err(failed)?,
            };
            *connection = Some(StoreConnection::configure(sqlite, self.path.is_some())?);
        }
        operation(connection.as_mut().expect("opening the connection succeeded"))
    }
}

fn open_file(path: &Path) -> Result<Connection, JsError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(failed)?;
    }
    #[cfg(unix)]
    {
        use std::{fs::OpenOptions, io::ErrorKind, os::unix::fs::OpenOptionsExt};
        // SQLite creates its sidecars with the database file's permissions.
        match OpenOptions::new().write(true).create_new(true).mode(0o600).open(path) {
            Ok(file) => drop(file),
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
            Err(error) => return Err(failed(error)),
        }
    }
    Connection::open(path).map_err(failed)
}

pub struct StoreConnection(Connection);

impl StoreConnection {
    fn configure(mut database: Connection, durable: bool) -> Result<Self, JsError> {
        database.busy_timeout(Duration::from_secs(5)).map_err(failed)?;
        if durable {
            let mode: String = database.query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0)).map_err(failed)?;
            if mode != "wal" {
                return Err(failed(format!("cannot use WAL mode ({mode})")));
            }
        }
        database.execute_batch("PRAGMA foreign_keys = ON; PRAGMA synchronous = FULL;").map_err(failed)?;

        // Read the version again under the write lock so two app windows cannot both make the schema. Koi keeps no
        // migrations: a database of another version is emptied, then made anew, its old sessions lost.
        let version = database.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0)).map_err(failed)?;
        if version != SCHEMA_VERSION {
            // Space freed by archiving and removing sessions goes back to the disk (`reclaim`); a mode taken by an
            // empty database at once, by one made anew below with its VACUUM.
            database.execute_batch("PRAGMA auto_vacuum = INCREMENTAL").map_err(failed)?;
            let making = database.transaction_with_behavior(TransactionBehavior::Immediate).map_err(failed)?;
            let version = making.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0)).map_err(failed)?;
            if version > SCHEMA_VERSION {
                return Err(failed(format!("schema version {version} is newer than supported ({SCHEMA_VERSION})")));
            }
            if version != SCHEMA_VERSION {
                let old: Vec<(String, String)> = making
                    .prepare("SELECT type, name FROM sqlite_schema WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'")
                    .map_err(failed)?
                    .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
                    .map_err(failed)?
                    .collect::<rusqlite::Result<_>>()
                    .map_err(failed)?;
                // Every table goes: references between them are checked once all are gone.
                making.execute_batch("PRAGMA defer_foreign_keys = ON").map_err(failed)?;
                for (kind, name) in old {
                    making.execute_batch(&format!("DROP {} IF EXISTS \"{}\"", kind.to_uppercase(), name.replace('"', "\"\""))).map_err(failed)?;
                }
                making.execute_batch(include_str!("schema.sql")).map_err(failed)?;
            }
            making.commit().map_err(failed)?;
            let mode: u32 = database.pragma_query_value(None, "auto_vacuum", |row| row.get(0)).map_err(failed)?;
            if mode != 2 {
                database.execute_batch("VACUUM").map_err(failed)?;
            }
        }
        Ok(Self(database))
    }

    pub fn list(&mut self, scope: String, before: Option<SessionCursor>, limit: Option<u32>, workspace: Option<String>) -> Result<SessionPage, JsError> {
        let limit = page_size(limit);
        let before = before.unwrap_or_else(|| SessionCursor { updated: i64::MAX, id: String::new() });
        let mut statement = self
            .0
            .prepare_cached(if workspace.is_some() {
                "SELECT payload_bytes, id, workspace, updated, payload FROM sessions
             WHERE scope = ?1 AND (updated, id) < (?2, ?3) AND workspace = ?5
             ORDER BY updated DESC, id DESC LIMIT ?4"
            } else {
                "SELECT payload_bytes, id, workspace, updated, payload FROM sessions
             WHERE scope = ?1 AND (updated, id) < (?2, ?3)
             ORDER BY updated DESC, id DESC LIMIT ?4"
            })
            .map_err(failed)?;
        let rows = match workspace {
            Some(workspace) => statement.query(params![scope, before.updated, before.id, (limit + 1) as u32, workspace]),
            None => statement.query(params![scope, before.updated, before.id, (limit + 1) as u32]),
        }
        .map_err(failed)?;
        let (rows, has_more) =
            read_page(rows, limit, |row| Ok(StoredSession { id: row.get(1)?, workspace: row.get(2)?, updated: row.get(3)?, payload: row.get(4)? }))?;
        Ok(SessionPage { rows, has_more })
    }

    pub fn save(&mut self, scope: String, row: StoredSession, messages: Vec<MessageUpdate>, truncate_from: Option<u32>) -> Result<(), JsError> {
        self.save_writing(scope, row, messages, truncate_from, None)
    }

    fn save_writing(
        &mut self,
        scope: String,
        row: StoredSession,
        messages: Vec<MessageUpdate>,
        truncate_from: Option<u32>,
        claim: Option<(String, u32)>,
    ) -> Result<(), JsError> {
        if row.payload.len() > SESSION_BYTES {
            return Err(failed("session descriptor exceeds 256 KiB"));
        }
        if messages.len() > MAX_WRITE_ROWS {
            return Err(failed("too many messages in one write"));
        }
        let mut batch_bytes = row.payload.len();
        for message in &messages {
            if message.payload.len() > MESSAGE_BYTES {
                return Err(failed("message exceeds 32 MiB"));
            }
            batch_bytes += message.payload.len();
            if batch_bytes > BATCH_BYTES {
                return Err(failed("message batch exceeds 64 MiB"));
            }
        }

        let transaction = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(failed)?;
        let saved = transaction
            .execute(
                "INSERT INTO sessions (scope, id, workspace, updated, payload) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (scope, id) DO UPDATE SET updated = excluded.updated, payload = excluded.payload
             WHERE sessions.workspace = excluded.workspace",
                params![scope, row.id, row.workspace, row.updated, row.payload],
            )
            .map_err(failed)?;
        if saved == 0 {
            return Err(failed("cannot change the workspace of an existing session"));
        }
        if let Some((id, ordinal)) = claim {
            let next: u32 = transaction
                .query_row("SELECT coalesce(max(ordinal) + 1, 0) FROM messages WHERE scope = ?1 AND session_id = ?2", params![scope, row.id], |row| row.get(0))
                .map_err(failed)?;
            if ordinal != next {
                return Err(failed("the transcript changed before the follow-up was claimed"));
            }
            require_follow_up(transaction.execute("DELETE FROM follow_ups WHERE scope = ?1 AND session_id = ?2 AND id = ?3", params![scope, row.id, id]))?;
        }
        if let Some(ordinal) = truncate_from {
            for table in ["messages", "prompts", "message_usage"] {
                transaction
                    .execute(&format!("DELETE FROM {table} WHERE scope = ?1 AND session_id = ?2 AND ordinal >= ?3"), params![scope, row.id, ordinal])
                    .map_err(failed)?;
            }
        }
        {
            let mut write = transaction
                .prepare_cached(
                    "INSERT INTO messages (scope, session_id, ordinal, id, payload) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT (scope, session_id, ordinal) DO UPDATE SET id = excluded.id, payload = excluded.payload",
                )
                .map_err(failed)?;
            let mut prompt = transaction
                .prepare_cached(
                    "INSERT INTO prompts (scope, session_id, ordinal, id, preview) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT (scope, session_id, ordinal) DO UPDATE SET id = excluded.id, preview = excluded.preview",
                )
                .map_err(failed)?;
            let mut remove_prompt = transaction.prepare_cached("DELETE FROM prompts WHERE scope = ?1 AND session_id = ?2 AND ordinal = ?3").map_err(failed)?;
            let mut usage = transaction
                .prepare_cached(
                    "INSERT INTO message_usage VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, CAST(?13 / 86400000 AS INTEGER))
                 ON CONFLICT (scope, session_id, ordinal) DO UPDATE SET harness = excluded.harness, model = excluded.model,
                   input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens, total_tokens = excluded.total_tokens,
                   cache_read_tokens = excluded.cache_read_tokens, cache_write_tokens = excluded.cache_write_tokens,
                   reasoning_tokens = excluded.reasoning_tokens, cost_usd = excluded.cost_usd, day = COALESCE(excluded.day, message_usage.day)",
                )
                .map_err(failed)?;
            let mut remove_usage =
                transaction.prepare_cached("DELETE FROM message_usage WHERE scope = ?1 AND session_id = ?2 AND ordinal = ?3").map_err(failed)?;
            for message in messages {
                write.execute(params![scope, row.id, message.ordinal, message.id, message.payload]).map_err(failed)?;
                if let Some(preview) = message.prompt_preview {
                    prompt.execute(params![scope, row.id, message.ordinal, message.id, preview]).map_err(failed)?;
                } else {
                    remove_prompt.execute(params![scope, row.id, message.ordinal]).map_err(failed)?;
                }
                if let Some(report) = message.usage {
                    usage
                        .execute(params![
                            scope,
                            row.id,
                            message.ordinal,
                            report.harness,
                            report.model,
                            report.input_tokens,
                            report.output_tokens,
                            report.total_tokens,
                            report.cache_read_tokens,
                            report.cache_write_tokens,
                            report.reasoning_tokens,
                            report.cost_usd,
                            report.completed_at
                        ])
                        .map_err(failed)?;
                } else {
                    remove_usage.execute(params![scope, row.id, message.ordinal]).map_err(failed)?;
                }
            }
        }
        transaction.commit().map_err(failed)
    }

    pub fn claim_follow_up(&mut self, scope: String, row: StoredSession, message: MessageUpdate) -> Result<(), JsError> {
        let claim = (message.id.clone(), message.ordinal);
        self.save_writing(scope, row, vec![message], None, Some(claim))
    }

    pub fn follow_ups(&mut self, scope: String) -> Result<Vec<SessionFollowUp>, JsError> {
        let mut statement = self
            .0
            .prepare_cached("SELECT session_id, id, text, images, note FROM follow_ups WHERE scope = ?1 ORDER BY session_id, position, id")
            .map_err(failed)?;
        let rows = statement
            .query_map([scope], |row| {
                Ok(SessionFollowUp { session: row.get(0)?, follow_up: FollowUp { id: row.get(1)?, text: row.get(2)?, images: row.get(3)?, note: row.get(4)? } })
            })
            .map_err(failed)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(failed)
    }

    pub fn enqueue(&mut self, scope: String, session: String, item: FollowUp, files: String) -> Result<(), JsError> {
        if files.len() + item.text.len() > MESSAGE_BYTES {
            return Err(failed("queued prompt exceeds 32 MiB"));
        }
        let transaction = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(failed)?;
        transaction
            .execute(
                "INSERT INTO follow_ups (scope, session_id, id, position, text, images, note)
             VALUES (?1, ?2, ?3, (SELECT coalesce(max(position) + 1, 0) FROM follow_ups WHERE scope = ?1 AND session_id = ?2), ?4, ?5, ?6)",
                params![scope, session, item.id, item.text, item.images, item.note],
            )
            .map_err(failed)?;
        if item.images > 0 {
            transaction
                .execute("INSERT INTO follow_up_payloads (scope, session_id, id, files) VALUES (?1, ?2, ?3, ?4)", params![scope, session, item.id, files])
                .map_err(failed)?;
        }
        transaction.commit().map_err(failed)
    }

    pub fn follow_up_files(&mut self, scope: String, session: String, id: String) -> Result<String, JsError> {
        self.0
            .query_row(
                "SELECT coalesce(follow_up_payloads.files, '[]') FROM follow_ups LEFT JOIN follow_up_payloads USING (scope, session_id, id)
                 WHERE follow_ups.scope = ?1 AND follow_ups.session_id = ?2 AND follow_ups.id = ?3",
                params![scope, session, id],
                |row| row.get(0),
            )
            .optional()
            .map_err(failed)?
            .ok_or_else(|| failed("that prompt is no longer queued"))
    }

    pub fn edit_follow_up(&mut self, scope: String, session: String, id: String, text: String) -> Result<(), JsError> {
        let remaining = MESSAGE_BYTES.checked_sub(text.len()).ok_or_else(|| failed("queued prompt exceeds 32 MiB"))?;
        let changed = self
            .0
            .execute(
                "UPDATE follow_ups SET text = ?4 WHERE scope = ?1 AND session_id = ?2 AND id = ?3
             AND coalesce((SELECT payload_bytes FROM follow_up_payloads WHERE scope = ?1 AND session_id = ?2 AND id = ?3), 0) <= ?5",
                params![scope, session, id, text, remaining as i64],
            )
            .map_err(failed)?;
        if changed == 1 {
            return Ok(());
        }
        let exists: bool = self
            .0
            .query_row("SELECT EXISTS(SELECT 1 FROM follow_ups WHERE scope = ?1 AND session_id = ?2 AND id = ?3)", params![scope, session, id], |row| {
                row.get(0)
            })
            .map_err(failed)?;
        if exists { Err(failed("queued prompt exceeds 32 MiB")) } else { Err(failed("that prompt is no longer queued")) }
    }

    pub fn note_follow_up(&mut self, scope: String, session: String, id: String, note: Option<String>) -> Result<(), JsError> {
        require_follow_up(self.0.execute("UPDATE follow_ups SET note = ?4 WHERE scope = ?1 AND session_id = ?2 AND id = ?3", params![scope, session, id, note]))
    }

    pub fn order_follow_ups(&mut self, scope: String, session: String, ids: Vec<String>) -> Result<(), JsError> {
        let transaction = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(failed)?;
        {
            let mut update =
                transaction.prepare_cached("UPDATE follow_ups SET position = ?4 WHERE scope = ?1 AND session_id = ?2 AND id = ?3").map_err(failed)?;
            for (position, id) in ids.into_iter().enumerate() {
                require_follow_up(update.execute(params![scope, session, id, position as i64]))?;
            }
        }
        transaction.commit().map_err(failed)
    }

    pub fn remove_follow_up(&mut self, scope: String, session: String, id: String) -> Result<(), JsError> {
        require_follow_up(self.0.execute("DELETE FROM follow_ups WHERE scope = ?1 AND session_id = ?2 AND id = ?3", params![scope, session, id]))
    }

    pub fn remove(&mut self, scope: String, id: String) -> Result<(), JsError> {
        self.0.execute("DELETE FROM sessions WHERE scope = ?1 AND id = ?2", params![scope, id]).map_err(failed)?;
        self.reclaim()
    }

    /// Everything kept for `scope` (a machine the user forgot): its sessions with all they hold, and its records.
    pub fn remove_scope(&mut self, scope: String) -> Result<(), JsError> {
        let transaction = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(failed)?;
        transaction.execute("DELETE FROM sessions WHERE scope = ?1", [&scope]).map_err(failed)?;
        transaction.execute("DELETE FROM records WHERE scope = ?1", [&scope]).map_err(failed)?;
        transaction.commit().map_err(failed)?;
        self.reclaim()
    }

    /// Gives the pages rows left free back to the disk, a bounded number at a time, so a removal stays quick.
    fn reclaim(&mut self) -> Result<(), JsError> {
        self.0.execute_batch("PRAGMA incremental_vacuum(4096)").map_err(failed)
    }

    /// Records of `kind`, in the order first written.
    pub fn records(&mut self, scope: String, kind: String) -> Result<Vec<StoredRecord>, JsError> {
        let mut statement = self.0.prepare_cached("SELECT id, payload FROM records WHERE scope = ?1 AND kind = ?2 ORDER BY rowid").map_err(failed)?;
        let rows = statement.query_map(params![scope, kind], |row| Ok(StoredRecord { id: row.get(0)?, payload: row.get(1)? })).map_err(failed)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(failed)
    }

    pub fn put_record(&mut self, scope: String, kind: String, record: StoredRecord) -> Result<(), JsError> {
        if record.payload.len() > RECORD_BYTES {
            return Err(failed("record exceeds 256 KiB"));
        }
        self.0
            .prepare_cached(
                "INSERT INTO records (scope, kind, id, payload) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (scope, kind, id) DO UPDATE SET payload = excluded.payload",
            )
            .map_err(failed)?
            .execute(params![scope, kind, record.id, record.payload])
            .map_err(failed)?;
        Ok(())
    }

    pub fn remove_record(&mut self, scope: String, kind: String, id: String) -> Result<(), JsError> {
        self.0
            .prepare_cached("DELETE FROM records WHERE scope = ?1 AND kind = ?2 AND id = ?3")
            .map_err(failed)?
            .execute(params![scope, kind, id])
            .map_err(failed)?;
        Ok(())
    }

    /// Archives a session: `row` (its descriptor saying so) is saved, and its messages with `extra` go into one zstd frame
    /// in place of their rows. Prompts and usage stay, so its history still counts. Archiving one twice is refused.
    pub fn archive(&mut self, scope: String, row: StoredSession, extra: String) -> Result<ArchiveSize, JsError> {
        let transaction = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(failed)?;
        let archived: bool = transaction
            .query_row("SELECT EXISTS(SELECT 1 FROM archives WHERE scope = ?1 AND session_id = ?2)", params![scope, row.id], |row| row.get(0))
            .map_err(failed)?;
        if archived {
            return Err(failed("that session is archived already"));
        }
        let saved = transaction
            .execute("UPDATE sessions SET updated = ?3, payload = ?4 WHERE scope = ?1 AND id = ?2", params![scope, row.id, row.updated, row.payload])
            .map_err(failed)?;
        if saved == 0 {
            return Err(failed("no such session"));
        }
        let mut plain = Vec::new();
        {
            let mut statement = transaction
                .prepare_cached("SELECT ordinal, id, payload FROM messages WHERE scope = ?1 AND session_id = ?2 ORDER BY ordinal")
                .map_err(failed)?;
            let mut rows = statement.query(params![scope, row.id]).map_err(failed)?;
            while let Some(message) = rows.next().map_err(failed)? {
                let ordinal: u32 = message.get(0).map_err(failed)?;
                plain.push(b'm');
                plain.extend_from_slice(&ordinal.to_le_bytes());
                push_text(&mut plain, message.get_ref(1).map_err(failed)?.as_str().map_err(failed)?);
                push_text(&mut plain, message.get_ref(2).map_err(failed)?.as_str().map_err(failed)?);
            }
        }
        plain.push(b'x');
        push_text(&mut plain, &extra);
        let blob = zstd::stream::encode_all(plain.as_slice(), ARCHIVE_LEVEL).map_err(failed)?;
        let size = ArchiveSize { before: plain.len() as f64, after: blob.len() as f64 };
        transaction
            .execute("INSERT INTO archives (scope, session_id, bytes, blob) VALUES (?1, ?2, ?3, ?4)", params![scope, row.id, plain.len() as i64, blob])
            .map_err(failed)?;
        transaction.execute("DELETE FROM messages WHERE scope = ?1 AND session_id = ?2", params![scope, row.id]).map_err(failed)?;
        transaction.commit().map_err(failed)?;
        self.reclaim()?;
        Ok(size)
    }

    /// Restores an archived session exactly as it was archived: its message rows come back, `row` is saved, and the
    /// archive goes. Answers the `extra` it was archived with.
    pub fn unarchive(&mut self, scope: String, row: StoredSession) -> Result<String, JsError> {
        let transaction = self.0.transaction_with_behavior(TransactionBehavior::Immediate).map_err(failed)?;
        let blob: Vec<u8> = transaction
            .query_row("SELECT blob FROM archives WHERE scope = ?1 AND session_id = ?2", params![scope, row.id], |row| row.get(0))
            .optional()
            .map_err(failed)?
            .ok_or_else(|| failed("that session is not archived"))?;
        let plain = zstd::stream::decode_all(blob.as_slice()).map_err(failed)?;
        let mut extra = String::new();
        {
            let mut insert =
                transaction.prepare_cached("INSERT INTO messages (scope, session_id, ordinal, id, payload) VALUES (?1, ?2, ?3, ?4, ?5)").map_err(failed)?;
            let mut rest = plain.as_slice();
            while let Some((&tag, after)) = rest.split_first() {
                rest = after;
                match tag {
                    b'm' => {
                        let ordinal = u32::from_le_bytes(take(&mut rest, 4)?.try_into().map_err(failed)?);
                        let id = take_text(&mut rest)?;
                        let payload = take_text(&mut rest)?;
                        insert.execute(params![scope, row.id, ordinal, id, payload]).map_err(failed)?;
                    }
                    b'x' => extra = take_text(&mut rest)?.to_owned(),
                    _ => return Err(failed("the archive is damaged")),
                }
            }
        }
        let saved = transaction
            .execute("UPDATE sessions SET updated = ?3, payload = ?4 WHERE scope = ?1 AND id = ?2", params![scope, row.id, row.updated, row.payload])
            .map_err(failed)?;
        if saved == 0 {
            return Err(failed("no such session"));
        }
        transaction.execute("DELETE FROM archives WHERE scope = ?1 AND session_id = ?2", params![scope, row.id]).map_err(failed)?;
        transaction.commit().map_err(failed)?;
        Ok(extra)
    }

    pub fn messages(&mut self, scope: String, id: String, before: Option<u32>, limit: Option<u32>) -> Result<MessagePage, JsError> {
        let limit = page_size(limit);
        let before = before.map(i64::from).unwrap_or(i64::from(u32::MAX) + 1);
        // Rank only the indexed keys and stored lengths first. Fetch payloads
        // after applying the byte limit, even if the next row is a large file.
        let mut statement = self
            .0
            .prepare_cached(
                "WITH candidates AS MATERIALIZED (
                SELECT ordinal, payload_bytes FROM messages
                WHERE scope = ?1 AND session_id = ?2 AND ordinal < ?3 ORDER BY ordinal DESC LIMIT ?4
             ), ranked AS MATERIALIZED (
                SELECT ordinal,
                       row_number() OVER (ORDER BY ordinal DESC) AS position,
                       sum(payload_bytes) OVER (ORDER BY ordinal DESC ROWS UNBOUNDED PRECEDING) AS bytes,
                       count(*) OVER () AS candidate_count
                FROM candidates
             )
             SELECT messages.ordinal, messages.id, messages.payload, ranked.position < ranked.candidate_count
             FROM ranked CROSS JOIN messages
             WHERE (ranked.position = 1 OR (ranked.position < ?4 AND ranked.bytes <= ?5))
               AND messages.scope = ?1 AND messages.session_id = ?2 AND messages.ordinal = ranked.ordinal
             ORDER BY ranked.ordinal DESC",
            )
            .map_err(failed)?;
        let mut cursor = statement.query(params![scope, id, before, (limit + 1) as u32, PAGE_BYTES as u32]).map_err(failed)?;
        let mut rows = Vec::with_capacity(limit);
        let mut has_more = false;
        while let Some(row) = cursor.next().map_err(failed)? {
            rows.push(StoredMessage { ordinal: row.get(0).map_err(failed)?, id: row.get(1).map_err(failed)?, payload: row.get(2).map_err(failed)? });
            has_more = row.get(3).map_err(failed)?;
        }
        Ok(MessagePage { rows, has_more })
    }

    pub fn prompts(&mut self, scope: String, id: String, before: Option<u32>, limit: Option<u32>) -> Result<PromptPage, JsError> {
        let limit = page_size(limit);
        let before = before.map(i64::from).unwrap_or(i64::from(u32::MAX) + 1);
        let mut statement = self
            .0
            .prepare_cached(
                "SELECT ordinal, id, preview FROM prompts
             WHERE scope = ?1 AND session_id = ?2 AND ordinal < ?3 ORDER BY ordinal DESC LIMIT ?4",
            )
            .map_err(failed)?;
        let mut rows = statement
            .query_map(params![scope, id, before, (limit + 1) as u32], |row| Ok(PromptSummary { ordinal: row.get(0)?, id: row.get(1)?, preview: row.get(2)? }))
            .map_err(failed)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(failed)?;
        let has_more = rows.len() > limit;
        rows.truncate(limit);
        Ok(PromptPage { rows, has_more })
    }

    pub fn prompt(&mut self, scope: String, id: String, message: String) -> Result<Option<String>, JsError> {
        self.0
            .prepare_cached(
                "SELECT prompt_text.text FROM messages
             JOIN prompts USING (scope, session_id, ordinal)
             JOIN prompt_text USING (scope, session_id, ordinal)
             WHERE messages.scope = ?1 AND messages.session_id = ?2 AND messages.id = ?3",
            )
            .map_err(failed)?
            .query_row(params![scope, id, message], |row| row.get(0))
            .optional()
            .map_err(failed)
    }

    pub fn usage(&mut self, scope: String, id: String) -> Result<UsageReport, JsError> {
        let read = self.0.transaction().map_err(failed)?;
        let total = read
            .prepare_cached(&format!("SELECT {USAGE_TOTALS} FROM message_usage WHERE scope = ?1 AND session_id = ?2"))
            .map_err(failed)?
            .query_row(params![scope, id], |row| usage_totals(row, 0))
            .map_err(failed)?;
        let mut models = read
            .prepare_cached(&format!(
                "SELECT harness, model, {USAGE_TOTALS} FROM message_usage WHERE scope = ?1 AND session_id = ?2
             GROUP BY harness, model ORDER BY COUNT(*) DESC, harness, model LIMIT ?3"
            ))
            .map_err(failed)?
            .query_map(params![scope, id, (MAX_USAGE_MODELS + 1) as u32], |row| {
                Ok(UsageModel { harness: row.get(0)?, model: row.get(1)?, total: usage_totals(row, 2)? })
            })
            .map_err(failed)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(failed)?;
        read.commit().map_err(failed)?;
        let models_truncated = models.len() > MAX_USAGE_MODELS;
        models.truncate(MAX_USAGE_MODELS);
        Ok(UsageReport { total, models, models_truncated })
    }

    pub fn usage_overview(&mut self, scope: String, filter: UsageFilter) -> Result<UsageOverview, JsError> {
        if !(1..=366).contains(&filter.to_day.saturating_sub(filter.from_day)) {
            return Err(failed("usage date range must span 1 to 366 days"));
        }
        let read = self.0.transaction().map_err(failed)?;
        let selection = "FROM message_usage WHERE scope = ?1 AND day >= ?2 AND day < ?3
                         AND (?4 IS NULL OR harness = ?4) AND (?5 IS NULL OR model = ?5)";
        let args = params![scope, filter.from_day, filter.to_day, filter.harness, filter.model];
        let total =
            read.prepare_cached(&format!("SELECT {USAGE_TOTALS} {selection}")).map_err(failed)?.query_row(args, |row| usage_totals(row, 0)).map_err(failed)?;
        let days = read
            .prepare_cached(&format!("SELECT day, {USAGE_TOTALS} {selection} GROUP BY day ORDER BY day"))
            .map_err(failed)?
            .query_map(args, |row| Ok(UsageDay { day: row.get(0)?, total: usage_totals(row, 1)? }))
            .map_err(failed)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(failed)?;
        let mut models = read
            .prepare_cached(&format!(
                "SELECT harness, model, {USAGE_TOTALS} {selection}
             GROUP BY harness, model ORDER BY SUM(total_tokens) DESC, COUNT(*) DESC, harness, model LIMIT ?6"
            ))
            .map_err(failed)?
            .query_map(params![scope, filter.from_day, filter.to_day, filter.harness, filter.model, (MAX_USAGE_MODELS + 1) as u32], |row| {
                Ok(UsageModel { harness: row.get(0)?, model: row.get(1)?, total: usage_totals(row, 2)? })
            })
            .map_err(failed)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(failed)?;
        read.commit().map_err(failed)?;
        let models_truncated = models.len() > MAX_USAGE_MODELS;
        models.truncate(MAX_USAGE_MODELS);
        Ok(UsageOverview { report: UsageReport { total, models, models_truncated }, days })
    }
}

fn usage_totals(row: &Row<'_>, offset: usize) -> rusqlite::Result<UsageTotals> {
    Ok(UsageTotals {
        messages: row.get(offset)?,
        input_tokens: row.get(offset + 1)?,
        output_tokens: row.get(offset + 2)?,
        total_tokens: row.get(offset + 3)?,
        cache_read_tokens: row.get(offset + 4)?,
        cache_write_tokens: row.get(offset + 5)?,
        reasoning_tokens: row.get(offset + 6)?,
        cost_usd: row.get(offset + 7)?,
    })
}

fn push_text(into: &mut Vec<u8>, text: &str) {
    into.extend_from_slice(&(text.len() as u64).to_le_bytes());
    into.extend_from_slice(text.as_bytes());
}

fn take<'a>(from: &mut &'a [u8], length: usize) -> Result<&'a [u8], JsError> {
    if from.len() < length {
        return Err(failed("the archive is damaged"));
    }
    let (taken, rest) = from.split_at(length);
    *from = rest;
    Ok(taken)
}

fn take_text<'a>(from: &mut &'a [u8]) -> Result<&'a str, JsError> {
    let length = u64::from_le_bytes(take(from, 8)?.try_into().map_err(failed)?);
    std::str::from_utf8(take(from, usize::try_from(length).map_err(failed)?)?).map_err(failed)
}

fn page_size(limit: Option<u32>) -> usize {
    limit.unwrap_or(64).clamp(1, MAX_PAGE_ROWS) as usize
}

fn read_page<T>(mut cursor: Rows<'_>, limit: usize, decode: impl Fn(&Row<'_>) -> rusqlite::Result<T>) -> Result<(Vec<T>, bool), JsError> {
    let mut page = Vec::with_capacity(limit);
    let mut bytes = 0;
    while let Some(row) = cursor.next().map_err(failed)? {
        let size = row.get::<_, u32>(0).map_err(failed)? as usize;
        // Let an oversized message occupy its own page so it cannot prevent
        // scrolling to the messages before it. A write bounds that exception.
        if page.len() == limit || (!page.is_empty() && bytes + size > PAGE_BYTES) {
            return Ok((page, true));
        }
        page.push(decode(row).map_err(failed)?);
        bytes += size;
    }
    Ok((page, false))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestFile(PathBuf);

    impl TestFile {
        fn new() -> Self {
            let millis = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
            Self(std::env::temp_dir().join(format!("koi-store-{}-{millis}.sqlite3", std::process::id())))
        }

        fn open(&self) -> Database {
            Database::new(self.0.clone())
        }
    }

    impl Drop for TestFile {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }

    fn session(id: &str, workspace: &str, updated: i64) -> StoredSession {
        StoredSession { id: id.into(), workspace: workspace.into(), updated, payload: "{}".into() }
    }

    fn message(ordinal: u32, id: &str) -> MessageUpdate {
        MessageUpdate { ordinal, id: id.into(), payload: "{}".into(), prompt_preview: None, usage: None }
    }

    #[test]
    fn follow_ups_are_isolated_and_claim_with_the_outgoing_message() {
        let file = TestFile::new();
        file.open()
            .run(|db| {
                for scope in ["one", "two"] {
                    db.save(scope.into(), session("thread", "/work", 0), vec![], None)?;
                    for id in ["first", "second"] {
                        db.enqueue(scope.into(), "thread".into(), FollowUp { id: id.into(), text: id.into(), images: 1, note: None }, "attachment".into())?;
                    }
                }
                db.order_follow_ups("one".into(), "thread".into(), vec!["second".into(), "first".into()])?;
                db.edit_follow_up("one".into(), "thread".into(), "second".into(), "edited".into())?;
                assert!(db.claim_follow_up("one".into(), session("thread", "/work", 1), message(1, "second")).is_err());
                Ok(())
            })
            .unwrap();
        file.open()
            .run(|db| {
                let rows = db.follow_ups("one".into())?;
                assert_eq!(rows.iter().map(|row| row.follow_up.text.as_str()).collect::<Vec<_>>(), ["edited", "first"]);
                assert_eq!(db.follow_up_files("one".into(), "thread".into(), "second".into())?, "attachment");
                assert!(db.messages("one".into(), "thread".into(), None, None)?.rows.is_empty());
                db.claim_follow_up("one".into(), session("thread", "/work", 1), message(0, "second"))?;
                assert_eq!(db.follow_ups("one".into())?[0].follow_up.id, "first");
                assert_eq!(db.messages("one".into(), "thread".into(), None, None)?.rows[0].id, "second");
                db.remove("one".into(), "thread".into())?;
                assert!(db.follow_ups("one".into())?.is_empty());
                assert_eq!(db.follow_ups("two".into())?.len(), 2);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn reopens_scoped_sessions_and_pages_timestamp_ties() {
        let file = TestFile::new();
        file.open()
            .run(|db| {
                db.save("one".into(), session("a", "/project", 5), vec![], None)?;
                db.save("one".into(), session("b", "/project", 5), vec![], None)?;
                db.save("one".into(), session("c", "/elsewhere", 9), vec![], None)?;
                db.save("two".into(), session("b", "/project", 10), vec![message(0, "private")], None)
            })
            .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&file.0).unwrap().permissions().mode();
            assert_eq!(mode & 0o077, 0);
        }
        file.open()
            .run(|db| {
                let page = db.list("one".into(), None, Some(1), Some("/project".into()))?;
                assert_eq!(page.rows[0].id, "b");
                assert!(page.has_more);
                let cursor = SessionCursor { updated: page.rows[0].updated, id: page.rows[0].id.clone() };
                let page = db.list("one".into(), Some(cursor), Some(1), Some("/project".into()))?;
                assert_eq!(page.rows[0].id, "a");
                assert!(!page.has_more);
                assert!(db.messages("one".into(), "b".into(), None, None)?.rows.is_empty());
                assert_eq!(db.messages("two".into(), "b".into(), None, None)?.rows[0].id, "private");
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn replace_suffix_is_atomic_and_remove_cascades() {
        let file = TestFile::new();
        file.open()
            .run(|db| {
                db.save("one".into(), session("a", "/project", 1), vec![message(0, "prompt"), message(1, "reply")], None)?;
                let rejected = db.save("one".into(), session("a", "/project", 2), vec![message(1, "prompt")], Some(1));
                assert!(rejected.is_err());
                assert_eq!(db.list("one".into(), None, None, None)?.rows[0].updated, 1);
                assert_eq!(db.messages("one".into(), "a".into(), None, None)?.rows[0].id, "reply");
                db.save("one".into(), session("a", "/project", 3), vec![message(1, "new reply")], Some(1))?;
                assert_eq!(db.messages("one".into(), "a".into(), None, None)?.rows[0].id, "new reply");
                db.remove("one".into(), "a".into())?;
                assert!(db.messages("one".into(), "a".into(), None, None)?.rows.is_empty());
                assert!(db.list("one".into(), None, None, None)?.rows.is_empty());
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn a_large_message_has_a_page_of_its_own() {
        let file = TestFile::new();
        file.open()
            .run(|db| {
                let mut large = message(1, "large");
                large.payload = "a".repeat(PAGE_BYTES + 1);
                db.save("one".into(), session("a", "/project", 1), vec![message(0, "old"), large, message(2, "new")], None)?;
                let newest = db.messages("one".into(), "a".into(), None, None)?;
                assert_eq!((newest.rows.len(), newest.rows[0].ordinal, newest.has_more), (1, 2, true));
                let middle = db.messages("one".into(), "a".into(), Some(2), None)?;
                assert_eq!((middle.rows.len(), middle.rows[0].ordinal, middle.has_more), (1, 1, true));
                let oldest = db.messages("one".into(), "a".into(), Some(1), None)?;
                assert_eq!((oldest.rows.len(), oldest.rows[0].ordinal, oldest.has_more), (1, 0, false));
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn a_database_of_another_version_is_made_anew() {
        let file = TestFile::new();
        {
            let old = open_file(&file.0).unwrap();
            old.execute_batch("CREATE TABLE sessions (id TEXT); CREATE VIEW old_view AS SELECT id FROM sessions; PRAGMA user_version = 4;").unwrap();
        }
        file.open()
            .run(|db| {
                db.save("one".into(), session("a", "/project", 1), vec![message(0, "prompt")], None)?;
                assert_eq!(db.list("one".into(), None, None, None)?.rows.len(), 1);
                let mode: u32 = db.0.pragma_query_value(None, "auto_vacuum", |row| row.get(0)).unwrap();
                assert_eq!(mode, 2);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn archives_restore_exactly_and_keep_prompts_and_usage() {
        let memory = Database::in_memory();
        memory
            .run(|db| {
                let mut prompt = message(0, "prompt");
                prompt.payload = r#"{"role":"user","parts":[{"type":"text","text":"héllo"}]}"#.into();
                prompt.prompt_preview = Some("héllo".into());
                let mut reply = message(1, "reply");
                reply.payload = "x".repeat(100_000);
                reply.usage = Some(crate::ReportedUsage {
                    completed_at: Some(86_400_000.0),
                    harness: Some("test".into()),
                    model: None,
                    input_tokens: Some(1.0),
                    output_tokens: Some(2.0),
                    total_tokens: Some(3.0),
                    cache_read_tokens: None,
                    cache_write_tokens: None,
                    reasoning_tokens: None,
                    cost_usd: None,
                });
                db.save("one".into(), session("a", "/project", 1), vec![prompt, reply], None)?;
                let before = db.messages("one".into(), "a".into(), None, None)?.rows;

                let size = db.archive("one".into(), session("a", "/project", 2), "tails".into())?;
                assert!(size.after < size.before / 10.0);
                assert!(db.archive("one".into(), session("a", "/project", 2), String::new()).is_err());
                assert!(db.messages("one".into(), "a".into(), None, None)?.rows.is_empty());
                assert_eq!(db.prompts("one".into(), "a".into(), None, None)?.rows.len(), 1);
                assert_eq!(db.usage("one".into(), "a".into())?.total.total_tokens, Some(3.0));

                assert_eq!(db.unarchive("one".into(), session("a", "/project", 3))?, "tails");
                let after = db.messages("one".into(), "a".into(), None, None)?.rows;
                assert_eq!(
                    after.iter().map(|row| (row.ordinal, row.id.clone(), row.payload.clone())).collect::<Vec<_>>(),
                    before.iter().map(|row| (row.ordinal, row.id.clone(), row.payload.clone())).collect::<Vec<_>>()
                );
                assert_eq!(db.prompt("one".into(), "a".into(), "prompt".into())?.as_deref(), Some("héllo"));
                assert!(db.unarchive("one".into(), session("a", "/project", 4)).is_err());
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn records_keep_their_order_and_go_with_their_scope() {
        let memory = Database::in_memory();
        memory
            .run(|db| {
                let record = |id: &str, payload: &str| StoredRecord { id: id.into(), payload: payload.into() };
                db.put_record("one".into(), "task".into(), record("b", "1"))?;
                db.put_record("one".into(), "task".into(), record("a", "2"))?;
                db.put_record("one".into(), "task".into(), record("b", "3"))?;
                db.put_record("two".into(), "task".into(), record("c", "4"))?;
                let kept = db.records("one".into(), "task".into())?;
                assert_eq!(kept.iter().map(|row| (row.id.as_str(), row.payload.as_str())).collect::<Vec<_>>(), [("b", "3"), ("a", "2")]);
                assert!(db.put_record("one".into(), "task".into(), record("big", &"x".repeat(RECORD_BYTES + 1))).is_err());
                db.remove_record("one".into(), "task".into(), "b".into())?;
                db.save("one".into(), session("s", "/", 0), vec![message(0, "m")], None)?;
                db.remove_scope("one".into())?;
                assert!(db.records("one".into(), "task".into())?.is_empty());
                assert!(db.list("one".into(), None, None, None)?.rows.is_empty());
                assert_eq!(db.records("two".into(), "task".into())?.len(), 1);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn prompt_and_usage_indexes_follow_bounded_reads_and_atomic_history_rewrites() {
        let memory = Database::in_memory();
        memory
            .run(|db| {
                let mut old = message(0, "old");
                old.prompt_preview = Some("old".into());
                let mut recent = message(2, "recent");
                recent.prompt_preview = Some("recent".into());
                let mut response = message(1, "response");
                response.usage = Some(crate::ReportedUsage {
                    completed_at: None,
                    harness: Some("test".into()),
                    model: None,
                    input_tokens: Some(12.0),
                    output_tokens: Some(3.0),
                    total_tokens: Some(15.0),
                    cache_read_tokens: None,
                    cache_write_tokens: None,
                    reasoning_tokens: None,
                    cost_usd: None,
                });
                db.save("one".into(), session("thread", "/", 0), vec![old, recent, response], None)?;
                let page = db.prompts("one".into(), "thread".into(), None, Some(1))?;
                assert!(page.has_more);
                assert_eq!(page.rows[0].id, "recent");
                let earlier = db.prompts("one".into(), "thread".into(), Some(page.rows[0].ordinal), Some(1))?;
                assert!(!earlier.has_more);
                assert_eq!(earlier.rows[0].id, "old");
                assert_eq!(db.usage("one".into(), "thread".into())?.total.total_tokens, Some(15.0));

                let mut rejected = message(1, "new");
                rejected.prompt_preview = Some("x".repeat(241));
                assert!(db.save("one".into(), session("thread", "/", 1), vec![rejected], Some(1)).is_err());
                assert_eq!(db.prompts("one".into(), "thread".into(), None, None)?.rows.len(), 2);
                assert_eq!(db.usage("one".into(), "thread".into())?.total.total_tokens, Some(15.0));
                db.save("one".into(), session("thread", "/", 2), vec![message(1, "new")], Some(1))?;
                assert_eq!(db.prompts("one".into(), "thread".into(), None, None)?.rows.len(), 1);
                assert_eq!(db.usage("one".into(), "thread".into())?.total.messages, 0);
                db.remove("one".into(), "thread".into())?;
                assert!(db.prompts("one".into(), "thread".into(), None, None)?.rows.is_empty());
                Ok(())
            })
            .unwrap();
    }
}
