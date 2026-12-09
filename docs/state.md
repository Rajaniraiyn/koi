# Where state lives

Every kind of state Koi keeps has one tier, one owner module and one API. Koi is local-only and keeps no migrations:
when a stored format changes, the old data is dropped, never converted.

## The rules

| Tier | For | Not for | API |
|---|---|---|---|
| Memory | Anything this run alone needs: chats being shown, query answers, terminal scrollback, UI state. Every map or cache is bounded or released with what reads it. | Anything the user would miss after a relaunch. | signals and maps in the owner module |
| NSH `Storage` | Small preferences and small per-device state: a few KB per key, written now and then. | Anything that grows with use (transcripts, ledgers, logs). | `persisted`, `persistedRecord`, `remembered` (`src/lib/persisted.ts`); host keys through `hostStorage` (`src/host/storage.ts`) |
| SQLite (`koi-store`) | Structured, queryable or growing data a machine keeps: sessions, transcripts, prompts, usage, queued prompts, archives, the delegation records. | Preferences; anything a web build must keep (it has no SQLite). | `sessionStore`, `keptRecords` (`src/host/session-store.ts`) |
| Files in `${dataDir}` | Bulky blobs written whole, kept across launches: terminal tails, the keymap file, the find index's frecency. | Anything with many small writes or queries. | the owner module, a file per item, written to a temporary file and renamed |
| `${cacheDir}` | Blobs that can be rebuilt. Koi has none yet: nothing it keeps can be rebuilt without asking the user again. | Anything that cannot be rebuilt: the OS may clear it. | (none) |

Why: NSH's `Storage` is one JSON file per app (`storage.json` in the app's data folder on every native OS, the
browser's `localStorage` on the web), held in memory and rewritten whole, atomically, after each change, with a 5 MB
quota over everything. One growing value makes every small write rewrite it, and one value past the quota makes every
later write fail. SQLite writes rows, has no such quota, and cascades a session's rows when it goes.

## What lives where

Memory, bounded: chats (a session's transcript leaves memory once it is saved, idle and unread, `sessions.ts` `evict`);
history pages loaded by a view; query entries (dropped 5 minutes after their last reader, `lib/query.ts`); terminal
scrollback (64 to 128 K characters per shell, `terminals.ts`); drafts' attached files (this run only); a new conversation's panels
(this run only: its id is made anew each launch).

`Storage`, per device (key: owner):
- `preferences`, `appearance`: `theme/preferences.ts`. `sidebar`: `ui/sidebar-layout.ts`. `shown`, `collapsed`:
  `app/nav.ts`. `palette-recent` (five): `app/command-palette.tsx`. `model-favorites`: `composer/models.ts`.
- `drafts`: `composer/drafts.ts`, one entry per place; a draft over 256 KiB lasts this run only.
- `panels` (a session's panel layout), `terminals` (which shell a terminal panel shows), `pages` (a browser panel's
  page): `panels/`.
- `machines`, `web-token`: `sync/registry.ts`. `koi-id`, `device-tokens`: `sync/pairing-server.ts`.
- `host:<id>:*`, a host's own settings: workspaces, defaults, delegation policy, the auto-archive rule, and the last
  launch's answers about its agents (`models:<agent>`, `health:<agent>`, `remembered`).
- `query:<name>:<args>`: a kept query's last answer, shown at once on the next launch (`lib/query.ts` `keep`).
- `nsh.window:*`: NSH's own window frames.

SQLite (`sessions.sqlite3` in `${dataDir}`, scoped by host id): sessions, messages, prompt previews, usage,
follow-ups and their files, archives, and records (`task`: the delegating machine's ledger; `delegated-session`: what
each delegated child session was started for).

Files in `${dataDir}`: `terminals/<host>/<id>.json` (a terminal's folder and tail), `keymap.json` (the user's keys),
`find/frecency` (koi-find), `ssh/` (SSH control sockets, or `~/.cache/koi` where that path is too long for a socket).
Outside it: isolated checkouts under `~/.koi/worktrees`, each with a `<path>.json` marker.

## Cleanup

Nothing that holds the user's work goes without asking: a dirty checkout is kept and flagged, never removed.

| What | Cleaned when | By | What the user sees |
|---|---|---|---|
| A session and all its rows (transcript, prompts, usage, queue, archive, its drafts, panels and delegation records) | The user deletes it | `removeSession`, SQLite cascade, `deleteSession` | Asked first |
| An archived session's cold data | Never on its own: compressed (zstd) into one blob until unarchived or deleted | `archive.ts` | Archived view |
| Idle sessions | After N days without activity, when "Archive idle sessions" is on (off by default); checked at launch and hourly | `archive.ts` | They move to Archived |
| SQLite free pages | Right after a removal or an archive, a bounded step (`incremental_vacuum`) | `koi-store` | Nothing |
| A database of another schema version | At open: emptied and made anew (no migrations) | `koi-store` | Old sessions are gone |
| Isolated checkouts | Clean: when their task finishes or session ends (setting "Remove clean checkouts automatically"), when their session is archived, and at launch for orphans. Dirty: never, flagged for review. Half-made: at launch after 10 minutes | `worktree/`, `index.ts` | Settings › Machines lists them |
| Terminal tails | The panel is closed; a tail untouched for 30 days at launch; with its session's archive (back on unarchive) | `terminals.ts` | Nothing |
| Delegation ledger | A session's finished tasks go with it; running ones finish their cancel first | `delegate/service.ts`, `ledger.ts` | Nothing |
| A forgotten machine's state | The user forgets it: its Storage keys, query answers, drafts, terminal panels, and (not for an SSH machine, whose sessions stay for when it is added again) its sessions and tails | `forgetHost`, `askForget` | Asked first |
| Query answers in memory | 5 minutes after their last reader | `lib/query.ts` | Nothing |
| Drafts | Sent, emptied, discarded, or their workspace removed | `composer/drafts.ts` | Long ones ask first |

Not cleaned yet, deliberately: `device-tokens` (one per paired device, until unpairing a device is a feature),
`find/frecency` (bounded by koi-find), the Storage keys of a format Koi no longer reads (they are tiny and NSH lists
no owner for a key to sweep by).

Still kept twice, to undo: this machine's agent models and health are `remembered` by the host (`host:this:models:*`,
`host:this:health:*`, which delegation reads before its probes answer) and kept again by the UI's queries
(`query:models:*`, `query:harnessHealth:*`, shown at once for every machine, paired ones too). One layer should own
"the last answer": the host's, with the UI query reading it stale and then fresh.
