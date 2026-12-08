use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

use nsh_core::prelude::JsError;
use rusqlite::{Connection, OptionalExtension, Row, Rows, TransactionBehavior, params};

use crate::{
    FollowUp, MessagePage, MessageUpdate, PromptPage, PromptSummary, SessionCursor, SessionFollowUp, SessionPage, StoredMessage, StoredSession, UsageDay,
    UsageFilter, UsageModel, UsageOverview, UsageReport, UsageTotals,
};

const PAGE_BYTES: usize = 1024 * 1024;
const SESSION_BYTES: usize = 256 * 1024;
// Four existing 5 MB inline attachments are encoded as base64 in a message.
const MESSAGE_BYTES: usize = 32 * 1024 * 1024;
const BATCH_BYTES: usize = 64 * 1024 * 1024;
const MAX_PAGE_ROWS: u32 = 256;
const MAX_WRITE_ROWS: usize = 256;
const SCHEMA_VERSION: u32 = 4;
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

        // Read the version again under the write lock so two app windows cannot
        // both try to apply the initial migration.
        let version = database.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0)).map_err(failed)?;
        if version != SCHEMA_VERSION {
            let migration = database.transaction_with_behavior(TransactionBehavior::Immediate).map_err(failed)?;
            let version = migration.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0)).map_err(failed)?;
            if version > SCHEMA_VERSION {
                return Err(failed(format!("schema version {version} is newer than supported ({SCHEMA_VERSION})")));
            }
            if version == 0 {
                migration.execute_batch(include_str!("schema.sql")).map_err(failed)?;
            }
            if version < 2 {
                migration.execute_batch(include_str!("read_indexes.sql")).map_err(failed)?;
            }
            if version < 3 {
                migration.execute_batch(include_str!("follow_ups.sql")).map_err(failed)?;
            }
            if version < 4 {
                migration.execute_batch(include_str!("usage_dates.sql")).map_err(failed)?;
            }
            migration.commit().map_err(failed)?;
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
            transaction
                .execute("DELETE FROM messages WHERE scope = ?1 AND session_id = ?2 AND ordinal >= ?3", params![scope, row.id, ordinal])
                .map_err(failed)?;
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
        Ok(())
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
    fn migrates_prompt_and_usage_indexes_from_existing_messages() {
        let file = TestFile::new();
        {
            let version_one = open_file(&file.0).unwrap();
            version_one.execute_batch(include_str!("schema.sql")).unwrap();
            version_one.execute("INSERT INTO sessions (scope, id, workspace, updated, payload) VALUES ('one', 'thread', '/', 0, '{}')", []).unwrap();
            let mut insert =
                version_one.prepare("INSERT INTO messages (scope, session_id, ordinal, id, payload) VALUES ('one', 'thread', ?1, ?2, ?3)").unwrap();
            insert.execute(params![0, "prompt", r#"{"role":"user","metadata":{"createdAt":86399999},"parts":[{"type":"text","text":" first "},{"type":"file","url":"private"},{"type":"text","text":"child","providerMetadata":{"koi":{"parentToolCallId":"child"}}},{"type":"text","text":"second "}]}"#]).unwrap();
            insert.execute(params![1, "reply", r#"{"role":"assistant","metadata":{"harness":"echo","model":"selected","reportedModel":"actual","durationMs":2,"usage":{"inputTokens":12,"outputTokens":5,"inputTokenDetails":{"cacheReadTokens":0}},"providerMetadata":{"unknown":{"extraTokens":900}}}}"#]).unwrap();
            insert.execute(params![2, "damaged", "invalid JSON"]).unwrap();
        }
        file.open()
            .run(|db| {
                let prompts = db.prompts("one".into(), "thread".into(), None, None)?;
                assert_eq!(prompts.rows.len(), 1);
                assert_eq!(prompts.rows[0].preview, "first \n\nsecond");
                assert_eq!(db.prompt("one".into(), "thread".into(), "prompt".into())?.as_deref(), Some("first \n\nsecond"));
                assert!(db.prompt("one".into(), "thread".into(), "reply".into())?.is_none());

                let usage = db.usage("one".into(), "thread".into())?;
                assert_eq!(usage.total.messages, 1);
                assert_eq!(usage.total.total_tokens, Some(17.0));
                assert_eq!(usage.total.cache_read_tokens, Some(0.0));
                assert_eq!(usage.total.cache_write_tokens, None);
                assert_eq!(usage.models[0].harness.as_deref(), Some("echo"));
                assert_eq!(usage.models[0].model.as_deref(), Some("actual"));
                assert!(db.usage("two".into(), "thread".into())?.models.is_empty());
                let overview = db.usage_overview("one".into(), UsageFilter { from_day: 1, to_day: 2, harness: None, model: None })?;
                assert_eq!(overview.days[0].day, 1);
                assert_eq!(overview.report.total.total_tokens, Some(17.0));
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
