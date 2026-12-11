//! Session history in the owning NSH app's data directory. Rust owns the
//! connection and runs every database operation on NSH's blocking pool.

use nsh_core::element::Ret;
use nsh_core::prelude::*;

#[cfg(not(target_arch = "wasm32"))]
mod database;
#[cfg(not(target_arch = "wasm32"))]
mod index;
#[cfg(not(target_arch = "wasm32"))]
mod search;

/// A session's position in descending activity order.
#[derive(JsObject)]
pub struct SessionCursor {
    pub updated: i64,
    pub id: String,
}

/// What a session list shows of the transcript, kept by `save` beside the session so a list parses no message. A read
/// answers it; what a write passes in its place is ignored.
#[derive(JsObject)]
pub struct SessionDigest {
    /// The transcript's length: one past its last message's ordinal.
    pub messages: u32,
    pub prompts: u32,
    /// The last prompt and the last reply's text, each a line of at most `DIGEST_LINE` characters; empty where there is none.
    pub last_prompt: String,
    pub last_reply: String,
    /// Ms since the epoch the transcript last grew (the `updated` of the last write that held messages); 0 when it never has.
    pub last_activity: i64,
    /// Asks waiting on the user: approvals requested and questions pending.
    pub pending: u32,
}

/// Indexed session metadata and its versioned JSON payload.
#[derive(JsObject)]
pub struct StoredSession {
    pub id: String,
    pub workspace: String,
    pub updated: i64,
    pub payload: String,
    pub digest: Option<SessionDigest>,
}

/// One transcript message at a stable zero-based position.
#[derive(JsObject)]
pub struct StoredMessage {
    pub ordinal: u32,
    pub id: String,
    pub payload: String,
}

/// A transcript update and the small fields that future reads can query independently.
#[derive(JsObject)]
pub struct MessageUpdate {
    pub ordinal: u32,
    pub id: String,
    pub payload: String,
    pub prompt_preview: Option<String>,
    pub usage: Option<ReportedUsage>,
}

/// A completion's normalized usage as reported by its harness.
#[derive(JsObject)]
pub struct ReportedUsage {
    pub completed_at: Option<f64>,
    pub harness: Option<String>,
    pub model: Option<String>,
    pub input_tokens: Option<f64>,
    pub output_tokens: Option<f64>,
    pub total_tokens: Option<f64>,
    pub cache_read_tokens: Option<f64>,
    pub cache_write_tokens: Option<f64>,
    pub reasoning_tokens: Option<f64>,
    pub cost_usd: Option<f64>,
}

/// A prompt's stable position and a short preview.
#[derive(JsObject)]
pub struct PromptSummary {
    pub ordinal: u32,
    pub id: String,
    pub preview: String,
}

/// A bounded page of prompts, independent of transcript and attachment bodies.
#[derive(JsObject)]
pub struct PromptPage {
    pub rows: Vec<PromptSummary>,
    pub has_more: bool,
}

/// A prompt of the conversation's rail: its place, a short preview and when it was sent (absent where the message
/// carries none, or its body is in an archive).
#[derive(JsObject)]
pub struct PromptEntry {
    pub ordinal: u32,
    pub id: String,
    pub preview: String,
    pub created: Option<f64>,
}

/// Every prompt of a session (the newest `PROMPT_INDEX_ROWS` of a longer one), oldest first.
#[derive(JsObject)]
pub struct PromptIndex {
    pub rows: Vec<PromptEntry>,
}

/// Totals over completions that report usage. An absent value was not reported by any.
#[derive(JsObject)]
pub struct UsageTotals {
    pub messages: u32,
    pub input_tokens: Option<f64>,
    pub output_tokens: Option<f64>,
    pub total_tokens: Option<f64>,
    pub cache_read_tokens: Option<f64>,
    pub cache_write_tokens: Option<f64>,
    pub reasoning_tokens: Option<f64>,
    pub cost_usd: Option<f64>,
}

/// Usage reported by one harness and model pair.
#[derive(JsObject)]
pub struct UsageModel {
    pub harness: Option<String>,
    pub model: Option<String>,
    pub total: UsageTotals,
}

/// One session's usage totals and largest groups by number of completions.
#[derive(JsObject)]
pub struct UsageReport {
    pub total: UsageTotals,
    pub models: Vec<UsageModel>,
    pub models_truncated: bool,
}

#[derive(JsObject)]
pub struct UsageFilter {
    pub from_day: u32,
    pub to_day: u32,
    pub harness: Option<String>,
    pub model: Option<String>,
}

#[derive(JsObject)]
pub struct UsageDay {
    pub day: u32,
    pub total: UsageTotals,
}

/// Dated usage for one host, independent of transcript reads.
#[derive(JsObject)]
pub struct UsageOverview {
    pub report: UsageReport,
    pub days: Vec<UsageDay>,
}

/// One match of a search: where it is, and a line of context with the words marked.
#[derive(JsObject)]
pub struct SearchHit {
    pub session: String,
    pub ordinal: u32,
    /// The part's place in the message.
    pub part: u32,
    /// `user` or `assistant`.
    pub role: String,
    /// The part's type: `text`, `reasoning`, `tool-bash`, `data-subagent`...
    pub kind: String,
    pub snippet: String,
    /// Where the query's words fall in `snippet`: start and end pairs, in UTF-16 units, in order, not overlapping.
    pub ranges: Vec<SearchRange>,
}

#[derive(JsObject)]
pub struct SearchRange {
    pub start: u32,
    pub end: u32,
}

/// A page of matches and where the next begins.
#[derive(JsObject)]
pub struct SearchPage {
    pub hits: Vec<SearchHit>,
    /// Pass it back to read the matches after these; none at the end.
    pub next: Option<String>,
}

/// A bounded page of session summaries.
#[derive(JsObject)]
pub struct SessionPage {
    pub rows: Vec<StoredSession>,
    pub has_more: bool,
}

/// A bounded page of one session’s transcript.
#[derive(JsObject)]
pub struct MessagePage {
    pub rows: Vec<StoredMessage>,
    pub has_more: bool,
}

/// The ordered queue's metadata, kept separate from its attachment bodies.
#[derive(JsObject)]
pub struct FollowUp {
    pub id: String,
    pub text: String,
    pub images: u32,
    pub note: Option<String>,
}

/// A follow-up summary with the session it belongs to.
#[derive(JsObject)]
pub struct SessionFollowUp {
    pub session: String,
    pub follow_up: FollowUp,
}

/// A record a host keeps by kind and id (`SessionStore.putRecord`): its JSON payload.
#[derive(JsObject)]
pub struct StoredRecord {
    pub id: String,
    pub payload: String,
}

/// What an archive took: the session's cold data in bytes before and after compression.
#[derive(JsObject)]
pub struct ArchiveSize {
    pub before: f64,
    pub after: f64,
}

#[native_module("koi-store")]
fn native(registry: &mut Registry) {
    registry.class::<SessionStore>();
}

/// The owning native app’s durable session database.
#[class]
pub struct SessionStore {
    #[cfg(not(target_arch = "wasm32"))]
    database: database::Database,
}

#[class]
impl SessionStore {
    /// Creates a handle. The database opens only once an operation runs.
    pub fn new(sys: System) -> Result<Self, JsError> {
        #[cfg(not(target_arch = "wasm32"))]
        {
            let root = sys.data_dir.ok_or_else(unavailable)?;
            Ok(Self { database: database::Database::new(root.join("sessions.sqlite3")) })
        }
        #[cfg(target_arch = "wasm32")]
        {
            let _ = sys;
            Err(unavailable())
        }
    }

    /// True when the platform has an owning native app data directory.
    pub fn available(sys: System) -> bool {
        cfg!(not(target_arch = "wasm32")) && sys.data_dir.is_some()
    }

    /// An isolated native SQLite database for previews and tests. It has no file access.
    pub fn in_memory() -> Result<Self, JsError> {
        #[cfg(not(target_arch = "wasm32"))]
        {
            Ok(Self { database: database::Database::in_memory() })
        }
        #[cfg(target_arch = "wasm32")]
        {
            Err(unavailable())
        }
    }

    /// Session summaries newest first, optionally filtered by workspace.
    pub fn list(&self, scope: String, before: Option<SessionCursor>, limit: Option<u32>, workspace: Option<String>) -> Later<SessionPage> {
        self.run(move |db| db.list(scope, before, limit, workspace))
    }

    /// Saves the session and changed messages together. Retrying a turn can
    /// replace a suffix by truncating from its first ordinal in the same transaction.
    pub fn save(&self, scope: String, row: StoredSession, messages: Vec<MessageUpdate>, truncate_from: Option<u32>) -> Later<SessionDigest> {
        self.run(move |db| db.save(scope, row, messages, truncate_from))
    }

    /// Queued prompt summaries in session and position order. Attachment bodies stay in SQLite.
    pub fn follow_ups(&self, scope: String) -> Later<Vec<SessionFollowUp>> {
        self.run(move |db| db.follow_ups(scope))
    }

    /// Stores one follow-up and its attachments at the end of the queue.
    pub fn enqueue(&self, scope: String, session: String, item: FollowUp, files: String) -> Later<()> {
        self.run(move |db| db.enqueue(scope, session, item, files))
    }

    /// Fetches only the selected follow-up's attachment bodies.
    pub fn follow_up_files(&self, scope: String, session: String, id: String) -> Later<String> {
        self.run(move |db| db.follow_up_files(scope, session, id))
    }

    /// Edits one queued prompt without reading its attachment bodies.
    pub fn edit_follow_up(&self, scope: String, session: String, id: String, text: String) -> Later<()> {
        self.run(move |db| db.edit_follow_up(scope, session, id, text))
    }

    /// Marks the delivery state of a queued steer.
    pub fn note_follow_up(&self, scope: String, session: String, id: String, note: Option<String>) -> Later<()> {
        self.run(move |db| db.note_follow_up(scope, session, id, note))
    }

    /// Reorders existing follow-ups in one transaction.
    pub fn order_follow_ups(&self, scope: String, session: String, ids: Vec<String>) -> Later<()> {
        self.run(move |db| db.order_follow_ups(scope, session, ids))
    }

    /// Removes one queued prompt.
    pub fn remove_follow_up(&self, scope: String, session: String, id: String) -> Later<()> {
        self.run(move |db| db.remove_follow_up(scope, session, id))
    }

    /// Claims one queued prompt and stores its outgoing user message atomically.
    pub fn claim_follow_up(&self, scope: String, row: StoredSession, message: MessageUpdate) -> Later<()> {
        self.run(move |db| db.claim_follow_up(scope, row, message))
    }

    /// Removes a session and its transcript in one transaction.
    pub fn remove(&self, scope: String, id: String) -> Later<()> {
        self.run(move |db| db.remove(scope, id))
    }

    /// Everything kept for `scope` (a machine the user forgot): its sessions with all they hold, and its records.
    pub fn remove_scope(&self, scope: String) -> Later<()> {
        self.run(move |db| db.remove_scope(scope))
    }

    /// The records of `kind`, in the order first written.
    pub fn records(&self, scope: String, kind: String) -> Later<Vec<StoredRecord>> {
        self.run(move |db| db.records(scope, kind))
    }

    /// Writes one record (up to 256 KiB), replacing the one of its id.
    pub fn put_record(&self, scope: String, kind: String, record: StoredRecord) -> Later<()> {
        self.run(move |db| db.put_record(scope, kind, record))
    }

    /// Removes the record `id` of `kind` in `scope`; nothing when there is none.
    pub fn remove_record(&self, scope: String, kind: String, id: String) -> Later<()> {
        self.run(move |db| db.remove_record(scope, kind, id))
    }

    /// Saves `row` and compresses the session's messages with `extra` into one blob in place of their rows.
    pub fn archive(&self, scope: String, row: StoredSession, extra: String) -> Later<ArchiveSize> {
        self.run(move |db| db.archive(scope, row, extra))
    }

    /// Restores an archived session's messages exactly, saves `row`, and answers the `extra` it was archived with.
    pub fn unarchive(&self, scope: String, row: StoredSession) -> Later<String> {
        self.run(move |db| db.unarchive(scope, row))
    }

    /// Transcript messages newest first, before the given exclusive ordinal.
    pub fn messages(&self, scope: String, id: String, before: Option<u32>, limit: Option<u32>) -> Later<MessagePage> {
        self.run(move |db| db.messages(scope, id, before, limit))
    }

    /// User prompts newest first, before the given exclusive ordinal.
    pub fn prompts(&self, scope: String, id: String, before: Option<u32>, limit: Option<u32>) -> Later<PromptPage> {
        self.run(move |db| db.prompts(scope, id, before, limit))
    }

    /// Every prompt of a session in one read, oldest first: place, preview and time, for the conversation's rail.
    pub fn prompt_index(&self, scope: String, id: String) -> Later<PromptIndex> {
        self.run(move |db| db.prompt_index(scope, id))
    }

    /// Reads one prompt's text, without its attachments.
    pub fn prompt(&self, scope: String, id: String, message: String) -> Later<Option<String>> {
        self.run(move |db| db.prompt(scope, id, message))
    }

    /// The messages of `scope` whose text holds every word of `query` (any case), newest session first, or the best match first
    /// with `relevance`. Past `limit` matches (at most 100) `next` reads on. The scan runs on the blocking pool.
    pub fn search(&self, scope: String, query: String, limit: Option<u32>, cursor: Option<String>, relevance: Option<bool>) -> Later<SearchPage> {
        self.run(move |db| db.search(scope, query, limit, cursor, relevance.unwrap_or(false)))
    }

    /// The whole `output` (as JSON) of the tool call at part `part` of message `message`, which a page holds only a preview of.
    pub fn body(&self, scope: String, id: String, message: String, part: u32) -> Later<Option<String>> {
        self.run(move |db| db.body(scope, id, message, part))
    }

    /// Aggregates small usage records without loading the transcript.
    pub fn usage(&self, scope: String, id: String) -> Later<UsageReport> {
        self.run(move |db| db.usage(scope, id))
    }

    /// Aggregates a bounded range of UTC days across the host's sessions.
    pub fn usage_overview(&self, scope: String, filter: UsageFilter) -> Later<UsageOverview> {
        self.run(move |db| db.usage_overview(scope, filter))
    }
}

impl SessionStore {
    #[cfg(not(target_arch = "wasm32"))]
    fn run<T: Ret + Send + 'static>(&self, operation: impl FnOnce(&mut database::StoreConnection) -> Result<T, JsError> + Send + 'static) -> Later<T> {
        let database = self.database.clone();
        Later::new(async move { blocking(move || database.run(operation)).await.map_err(|_| JsError::Error("session database worker stopped".into()))? })
    }

    #[cfg(target_arch = "wasm32")]
    fn run<T: Ret + 'static>(&self, _operation: impl FnOnce(&mut WebConnection) -> Result<T, JsError> + 'static) -> Later<T> {
        Later::new(async { Err(unavailable()) })
    }
}

fn unavailable() -> JsError {
    JsError::Error("session storage is unavailable on this platform".into()).with_code(nsh_core::element::codes::UNAVAILABLE)
}

#[cfg(target_arch = "wasm32")]
enum WebConnection {}

#[cfg(target_arch = "wasm32")]
impl WebConnection {
    fn follow_ups(&self, _: String) -> Result<Vec<SessionFollowUp>, JsError> {
        match *self {}
    }
    fn enqueue(&self, _: String, _: String, _: FollowUp, _: String) -> Result<(), JsError> {
        match *self {}
    }
    fn follow_up_files(&self, _: String, _: String, _: String) -> Result<String, JsError> {
        match *self {}
    }
    fn edit_follow_up(&self, _: String, _: String, _: String, _: String) -> Result<(), JsError> {
        match *self {}
    }
    fn note_follow_up(&self, _: String, _: String, _: String, _: Option<String>) -> Result<(), JsError> {
        match *self {}
    }
    fn order_follow_ups(&self, _: String, _: String, _: Vec<String>) -> Result<(), JsError> {
        match *self {}
    }
    fn remove_follow_up(&self, _: String, _: String, _: String) -> Result<(), JsError> {
        match *self {}
    }
    fn claim_follow_up(&self, _: String, _: StoredSession, _: MessageUpdate) -> Result<(), JsError> {
        match *self {}
    }
    fn list(&self, _: String, _: Option<SessionCursor>, _: Option<u32>, _: Option<String>) -> Result<SessionPage, JsError> {
        match *self {}
    }
    fn save(&self, _: String, _: StoredSession, _: Vec<MessageUpdate>, _: Option<u32>) -> Result<SessionDigest, JsError> {
        match *self {}
    }
    fn search(&self, _: String, _: String, _: Option<u32>, _: Option<String>, _: bool) -> Result<SearchPage, JsError> {
        match *self {}
    }
    fn body(&self, _: String, _: String, _: String, _: u32) -> Result<Option<String>, JsError> {
        match *self {}
    }
    fn remove(&self, _: String, _: String) -> Result<(), JsError> {
        match *self {}
    }
    fn messages(&self, _: String, _: String, _: Option<u32>, _: Option<u32>) -> Result<MessagePage, JsError> {
        match *self {}
    }
    fn prompts(&self, _: String, _: String, _: Option<u32>, _: Option<u32>) -> Result<PromptPage, JsError> {
        match *self {}
    }
    fn prompt_index(&self, _: String, _: String) -> Result<PromptIndex, JsError> {
        match *self {}
    }
    fn prompt(&self, _: String, _: String, _: String) -> Result<Option<String>, JsError> {
        match *self {}
    }
    fn usage(&self, _: String, _: String) -> Result<UsageReport, JsError> {
        match *self {}
    }
    fn remove_scope(&self, _: String) -> Result<(), JsError> {
        match *self {}
    }
    fn records(&self, _: String, _: String) -> Result<Vec<StoredRecord>, JsError> {
        match *self {}
    }
    fn put_record(&self, _: String, _: String, _: StoredRecord) -> Result<(), JsError> {
        match *self {}
    }
    fn remove_record(&self, _: String, _: String, _: String) -> Result<(), JsError> {
        match *self {}
    }
    fn archive(&self, _: String, _: StoredSession, _: String) -> Result<ArchiveSize, JsError> {
        match *self {}
    }
    fn unarchive(&self, _: String, _: StoredSession) -> Result<String, JsError> {
        match *self {}
    }
    fn usage_overview(&self, _: String, _: UsageFilter) -> Result<UsageOverview, JsError> {
        match *self {}
    }
}
