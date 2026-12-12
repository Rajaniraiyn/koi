# Rendering, state and sync at scale

Status: design study, 2026-12-11. Nothing here is implemented by this document. It is grounded in nsh 0.9.0 source
(`~/.cargo/registry/src/*/nsh-*-0.9.0`), headless measurements on this repository, and three reference codebases (T3 Code,
opencode, noop).

The goal: the only real limit on Koi is the cost of running agent processes. The UI, the store and the wire must cost the
same at 10 sessions and at 10,000, and the same for a session of 10 turns and one of 300 turns each holding 15 tool calls,
3-level subagent trees and 100 KB outputs.

## 0. How to read the numbers

- **Measured**: a test or preview in this repository, run headless (`nsh test`, Linux platform, 16 cores). Headless numbers
  cover JS, the reactive graph, the Rust core and layout. They contain no native views, no paint, no GPU. The runner also turns
  list/scroll culling off, so `Each` rows are all mounted there.
- **Read**: taken from source, with a file reference.
- **Extrapolated**: arithmetic from the two above. Marked as such.
- Wall-clock times of single steps in the harness include its own overhead (1 to 15 ms per step) and are not used. Core
  counts (`ops`, `commits`, `mountItems`, `layouts`, `textMeasures` from `app.workCounts()`) are deterministic and are the
  unit of comparison.
- The scratch benchmarks that produced these numbers were deleted. The reusable ones stay in the tree
  (`src/app/hot-path.test.tsx`, `src/conversation/switch.test.tsx`, `src/sidebar/scale.test.tsx`,
  `src/host/switch-perf.test.ts`). Stage 0 below turns the rest into budget tests.

## 1. The measured cost table

### 1.1 The path: JS, Rust core, native views

How a change travels (read):

1. A signal write runs its dependants synchronously inside the write (or at the end of a `batch`). The reactive graph itself is
   Rust (`nsh-core reactive.rs`, Solid 1.9 scheduling); only user closures run in QuickJS (`nsh-js reactive.rs`).
2. A binding that changed pushes an **op** (`SetText`, `SetProp`, `SetStyle`, `Create`, `Insert`, ...) onto the VM's queue
   (`nsh-js dom.rs:445`). Class changes are `SetProp` ops that the core resolves into a style.
3. Once per engine **turn** (`nsh-engine lib.rs:3579..4747`) the ops are applied to the core, which lays out (Taffy plus its own
   text engine) and emits **mount items** (`Create`, `Insert`, `Remove`, `Delete`, `Frame`, `ViewStyle`, `Text{layout}`,
   `Events`; `nsh-core mount.rs:801`). Up to `MAX_LIST_ROUNDS = 8` list rounds run in the same turn; everything merges into one
   `MountBatch` handed to the platform sink.
4. So bridging is **batched per turn, not per signal**. Layout and text shaping happen in Rust before the platform sees
   anything; the platform receives finished frames and typeset text.
5. Platforms: Android encodes the whole commit into one `byte[]` plus an object table, one JNI call per commit, applied on the
   UI thread (`nsh-platform-android encode.rs`, `Mounter.java`). iOS applies each item to UIKit views (`mount.rs:1428`). Linux
   makes one custom GTK widget per node. macOS makes one `NSView` per node with autoresizing off.
6. Mounting is **paced** (read, `nsh-core pace.rs`): after `PACE_AFTER = 64` new views in a turn, out-of-sight views under a
   scroll/list wait and are made `PACE_VIEWS = 32` per display frame. The source comment records 423 views taking one 87 ms
   frame on macOS, "about 0.2 ms a view all told". That is the only native per-view figure available; it is not measured here.
7. Culling (read): `content_culling` is on in the Linux, iOS and macOS apps and off in the headless runner. `Each` rows past
   `EAGER_ROWS = 32` inside a `Scroll` are placeholders until the core asks for them (`dom.rs:3713`, `cull.rs`).
   A `display:none` subtree lays out at zero size and its culled children are not made (`layout_tree.rs:480`, `cull.rs:417`).
   Effects, signals and timers in a hidden subtree keep running (nothing in the reactive layer reads `display`).

### 1.2 Per-unit costs (measured, headless Linux)

| Unit of work | ops | mount items | layouts | text measures | time (JS or wall) |
|---|---|---|---|---|---|
| Mount one `View` containing one `Text` (static) | 8 | 9 | 3 | 1 per distinct string | 14-20 us wall, 3-6 us JS; 1000: 14 ms; 5000: 76-101 ms |
| Same, bound class and text | 8 | 8 | 3 | ~0 | 5000: 17 ms JS |
| One text binding changes | 1 | 1-2 | 0 | 1 | 0.01 ms, flat in N |
| One class/style binding changes | 2-3 | 2-3 | 0 | 0-1 | 0.01 ms, flat in N |
| One shared flag read by N class bindings, flipped | 2-3 | 2-3 | 0 | 0 | N=1000: 0.4 ms; N=5000: 2.5 ms (O(readers), not O(changes)) |
| One shared signal read by 1000 `Text` bindings | 1000 | 1000 | 0 | 1000 | 0.76 ms, one commit |
| Prepend one row to a mounted `Each` of 1000 | 9 | 1010 | 6 | - | every row below re-framed |
| Remove a middle row of 1000 | 5 | 504 | - | - | |
| Swap two rows | 3 | 5 | - | - | |
| `List`, 10,000 rows, first render (fixed 32 px / wrapped text) | 453 / 297 | 382 / 248 | 187 / 146 | 38 / 25 | 1-2 ms; 37 / 24 cells mounted |
| `List` scroll 800 px | 32 / 30 | 80 / 76 | 0 / 60 | 16 / 10 | ~2 ops per scrolled row (`CellIndex` + `SetText`) |
| `List` rebind of a recycled cell | row body does not re-run; index signal set, item memo and bindings re-evaluate | | | | |
| Close that `List` | 151 / 103 | 114 / 78 | | | |

What this says. Mount is the expensive thing (about 8 ops and 3 layouts per `View` plus `Text`, and about 0.2 ms per view
natively on macOS by the core's own figure). An update is cheap and flat in N when the changed binding is the only reader of
its signal. A shared signal read by N bindings is O(N) in JS per write whether or not the outputs change. Text measure is paid
once per distinct string per width. Layout is paid per mounted view on mount and by the head-insert case above.

### 1.3 Reactive nodes (measured, `performance.now` in a handler)

| Node | Create | Wake (source written) | Dispose | Retained memory |
|---|---|---|---|---|
| signal | 0.09-0.11 us | - | freed at once when unreferenced | not measured; plan ~0.3 KB |
| `computed` (unread) | 0.33 us | 0.12 us | 0.06 us | ~475 B |
| `effect` | 0.30 us | 0.11 us | 0.07 us | ~100 B |
| `computed` + effect reading it | 0.65 us | | | |

Rules the numbers support:
- `computed` is **eager** (`reactive.rs:1507`, like Solid): 1000 unread computeds ran 1000 times at creation and 1000 again on
  one source write. An unread computed is an effect that also holds a value. Thousands of per-session computeds are a cost
  even when nothing reads them.
- Effects, memos and memos read by effects are disposed with their owner (measured: 0 further runs after the owner dropped).
- Context lookup walks the provider-frame list, linear in the number of providers in scope (read, `nsh-js reactive.rs:875`).
- Creation costs are tiny. **Wake cost times fan-out is what matters**: one write to a signal with R readers is R closure runs.

### 1.4 The Rust/JS bridge for data (measured)

| Operation | Cost |
|---|---|
| Sync native call, no payload | 0.3-1.3 us |
| Async native call (`Later`) | 16-21 us (a bare `await` is 0.7 us) |
| String argument into Rust | ~1.5 ms/MB (1 KB: 0.22 ms with SQLite write; 10 MB: 14.7 ms) |
| String returned from Rust | 3-8 ms/MB (1 MB: 7.9 ms; 10 MB: 29.9 ms), includes the SQLite read |
| Bytes (`Uint8Array`) | ~0.3 ms/MB (a copy); about 2x cheaper than the same data as a string |
| Structured object returned | ~0.5 us/object (100k objects: 72 ms); `JSON.parse` of the same: 0.73 us/object |
| `JSON.parse` | ~1 ms/MB (4.3 MB: 3.7 ms; 42.6 MB: 40 ms) |
| `safeValidateUIMessages` (zod over every part) | 3-3.6 ms/MB (4.3 MB: 15.6 ms; 42.6 MB: 119 ms; another run 7/17/53 ms for 4/16/40 MB) |
| `JSON.stringify` of messages | 1 MB output of one tool: 186 ms for 20 turns; 100 KB outputs: 25 ms |
| Plain native functions | synchronous, they block the JS thread (5 x `update(100k)`: 104 ms, zero timer ticks) |
| `Later<T>` functions | run on tokio's blocking pool; JS thread stays free (worst timer gap 0.06 ms during a 788 ms native `find`); the store serialises its calls |
| JS heap | 256 MB in `nsh test` and in apps embedded in another app (`Limits::default`, `nsh-core js/limits.rs`); none for the Linux/macOS/Windows hosts and the Android host (`Limits::standalone`). Do not rely on its absence: a 300-turn heavy session with unshared 100 KB strings hit "the JS heap is limited to 256 MB" in a test |
| GC pause | ~0.26 us per live JS object (25k live: 5.5 ms; 100k: 29 ms; 300k: 78 ms). A retained 50 MB flat string added nothing. Heap per small nested object: ~400 B (600k objects ran out) |

Candidate Rust moves, against their bridge cost (measured, with the Rust side from `std` only):

| Workload | JS | Rust | Verdict |
|---|---|---|---|
| Substring search over 50 MB | 89 ms (`includes`), 551 ms (regex) | 2.9 ms | Wins only if the text already lives in Rust: sending it in costs ~70 ms. Search **inside koi-store**. |
| Split 100 KB into lines, take first 20 | 0.004-0.4 ms | 0.02 ms + bridge | Not worth it |
| `JSON.parse` + validate 4-40 MB | 15-160 ms | not faster (structured return ~ `JSON.parse`) | Not worth it; **page instead** (a 48-row page is 1 ms) |
| Myers diff, 2,000 lines | 0.6 ms (1% edited), 6.6 ms (5%), 96 ms (20%) | 10-30x (extrapolated) | Only heavy diffs. Koi already uses `git diff` and the native `DiffView` |
| SQLite tail page (48 rows, 512 KB) | - | 0.53 ms + 0.47 ms parse | Already native |
| Walk a 42.6 MB, 4000-message session in 256-row pages | - | 33 ms total | Already native |
| `sessions` list of 50/256 among 5,000; one summary update | - | 0.09 / 0.34 ms; 0.028 ms | Flat in session count (in-memory store) |

## 2. Current-state audit

### 2.1 Workload used

The first brief (200 sessions, one with 2,000 plain turns, 10 subagents, 5 panel tabs) was replaced, on the user's word that
cost is the weight and depth of what a turn holds, by:
- sessions of 10 to 300 turns, each with up to 50 tools of many kinds, 100 KB to 1 MB outputs, 3 to 40 subagents per turn,
  nesting to depth 12 (and 40 for tree walks), up to 5,000 pending interactions, system/wake messages;
- 200 sessions in 20 workspaces for the sidebar and the wire;
- 20,000-line terminal, 2,000-line diff, 5,000-line file in panels.

Not measured: delegated runs on other machines, attachments, queued prompts, a `Conversation` under real streaming on a
device, signal/computed/effect counts at run time (ESM exports of `nsh` cannot be monkey-patched in a test; the counts below
are static counts of constructor calls per component, see upstream item "reactive node counts").

### 2.2 Per-dimension scaling of the session view

| Dimension | What grows | Measured, small to large | Big-O now | Should be | Where |
|---|---|---|---|---|---|
| Turns held, at open | core ops while mounting | 10 turns: 4101 ops; 100: 6981; 300: 8332; 300 with only 48 messages held: 4554 (mountItems 3174 / 4344 / 4643 / 3349) | O(turns held), 7-30 ops per unmounted turn | O(visible) | `conversation.tsx:148-203`, `List` first commit (upstream "List with initialScrollAtEnd...") |
| Turns, fixed part | what a session costs before any turn | ~4,000 ops, ~3,000 mount items independent of turn count (conversation chrome, composer, rail; attribution not isolated) | per switch | paid once, then a data swap | `conversation.tsx`, `workspace.tsx` |
| Turns, per chunk | `RunIndex` rebuild | 0.15 ms at 30 turns, 0.46 ms at 100, 1.5 ms at 300 (~5 us per held message); `pendingIn` 0.02 / 0.06 / 0.18 ms; `turnsOf` 0.02 / 0.06 / 0.14 ms | O(messages held) per chunk | O(changed) | `host/messages.ts:185`, `conversation/pending.ts:48`, `turns.ts` |
| Heap | whole transcript in JS | 300-turn heavy session: ~119 MB with shared strings; with unshared 100 KB strings the VM died at 256 MB | O(total bytes) | bounded by bytes | the held window (`host/sessions.ts` retention) |
| Tools per turn | collapsed/fold rows | open: 5 tools 4189 mountItems, 15 tools 3297, 50 tools 3294 (more than 8 tools mount as one summary row). `foldTurn`: 0.08 ms at 5 tools, 0.25 at 50, 0.67 at 150 | collapsed O(1) per turn; expanded O(tools) | same | `disclosure.ts`, `work.tsx:114`, `fold.ts` |
| Opening a 12-tool group | mount | 771 mountItems, 36 measures (~64 per row); expanding one bash row: 60-81 items | per expanded row | same, with a smaller per-row constant | `tool-row.tsx`, `row.tsx` |
| Tool output bytes | the UI | expanding a bash row costs the same at 1 KB, 100 KB and 1 MB (60 ops, 72 items); `look(bash)` 0.013 / 0.10 / 0.96 ms (O(bytes), ~1 ms/MB) in a computed per mounted row; folding all 300 turns: 38 ms | UI O(1); JS heap and parse O(bytes) | the body not held until expanded | `tool-views.tsx` `look()` |
| Subagent depth | tree walks | `agentTree` per row 0.19 ms (12 agents, depth 4), 0.14 ms (depth 12); `ancestors` at depth 40: 0.09 ms | flat in depth | flat | `agents.ts:196,201,285` |
| Subagents per turn, per chunk | core ops | one streamed chunk with 3 / 12 / 40 agents in mounted turns: **287 / 847 / 2247 ops** (mountItems 2, commits 1); with 30 turns of 12 agents and a plain last turn: 763 ops against 7 with none | 50-60 ops per agent **per chunk**, even for a turn that is not streaming | O(1): a chunk touches only the streaming turn | `runs.ts:93` (`agentsOf`), `agents-row.tsx:213`, `wake.tsx:77`; the exact binding that re-emits is not yet pinned |
| Subagent runs, session-wide | `sessionAgents` | 40 turns x 12 agents: 7 ms; x 40: 25 ms; x 100: 62 ms (~15 us per run), re-run on every chunk for each mounted link | O(all runs) per message change, per link | O(visible) | `runs.ts:109`, `session-link.tsx:65`, `panels/subagent.tsx:189`, `panels/delegated.tsx:181` |
| Pending interactions | `pendingIn` scan | 0 / 500 / 5000 pending in 100 turns: 0.04 / 0.24 / 1.9 ms | O(all parts) per chunk (per-message cache helps) | O(pending): an incrementally maintained index | `pending.ts:48-60` |
| Agent/session lookups per run | `scope.host.sessions().find(...)` inside `agentContext` | O(runs x sessions) per tree build | | O(1) keyed | `runs.ts:42,58,93,98` |
| Per-row `.find` over sessions in bindings | `tool-row.tsx:43` (`workspaceIn(scope)` -> `sessions().find`, one per mounted tool row, re-runs on any list change), `queue.tsx:110`, `usage.tsx:242`, `wake.tsx:96`, `stale-cache.tsx:20`, `agents-row.tsx:164`, `conversation.tsx:134`, `workspace.tsx:45,79,165`, `presence.ts:18`, `nav.ts:79,100` | each O(sessions) per list change | | O(1) keyed selector | listed |
| Disclosure state | `disclosure.ts:22`: one signal holding a record per session | each `choose` copies the record (O(opened)) and wakes every mounted row's `open()` binding | O(opened + mounted rows) per toggle | O(1): per-row key | `disclosure.ts` |
| `users` for recall | `conversation.tsx:186` filters every held message per change (read, not measured) | | O(held) | incremental | |
| Payload parse + validation | | 4 MB: 3 + 7 ms; 16 MB: 15 + 17 ms; 40.6 MB: 37 + 53 ms | linear in bytes | page (48 rows ~1 ms) | `switch-perf.test.ts` path |
| Static reactive nodes per component | (counts of constructor calls in source) | ToolRow 3 computeds; AgentsRow 4; Turn 2; Wake 1 + 1 `agentsOf` + 1 per run; Approval 1 effect; Question 2 signals; Queue 1 signal; sidebar row 2 computeds, 2 effects, 1 signal | | | |

Findings in one line each:
1. Nothing in the UI grows with **output size** or **depth**; the heap, parse and the per-chunk work do.
2. What grows with **agents per turn** is per-chunk work on rows that are not changing (50-60 ops per agent per chunk).
3. What grows with **turns held** is per-chunk index rebuilds (small) and first-commit mounts (large) and the heap (fatal).
4. What grows with **sessions** is the wire (below) and per-row `.find`s.

### 2.3 Sync (measured over a byte-counting loopback)

| Event | Size | Grows with |
|---|---|---|
| `hello` | 38 KB at 201 sessions (~188 B per session, including each session's whole `queue` with text) | sessions |
| every `lists` event | 37.8 KB at 201 sessions: all sessions, archived too (`serve.ts:41,57`) | sessions, per list change, per device. At 5,000 sessions: ~940 KB (extrapolated) |
| `resume` of 60 messages | returned 2 messages, 406 KB, one reply | bytes (bounded by page bytes) |
| history page | 4 messages, 406 KB each | bytes |
| streamed text delta | 123 B | |
| subagent record | 178 B | |
| nested tool-input delta | 137 B | |
| a 100 KB tool output | one 100,175 B frame | whole body at once |
| non-viewed sessions | `message` and `turn` events dropped unless followed (`serve.ts:57-60`); pending approvals and questions are **not** sent, only the `waiting` boolean (`sessions.ts:30`) | good |

Also read: a hidden `plan`, `subagent`, `delegated` or turn-changes panel holds a **chat lease** (`useChatLease`, `scope.ts:14`),
which keeps the mirrored chat followed and stops `idleChat` from parking it (`connect.ts:67-75`). Lease count is panel count,
not visibility.

### 2.4 The 200-session sidebar (measured, Linux, 20 workspaces x 10)

| | ops | mountItems | notes |
|---|---|---|---|
| At open | 8,123 | 5,644 | 59 cells of ~220 lines (virtualized) = ~95 mount items per cell |
| "Show all" | 1,467 | 903 | cell count stays 59 |
| One session's title changes | 34 | 2 | the 34 ops are the problem, not the 2 items |
| Replace the list by an equal one | 0 | 0 | keyed reuse works |

Per row (static): 2 computeds, 2 effects, 1 signal in `rows.tsx` (includes list-level ones). The sidebar is already the
best-behaved surface: virtualized, keyed, with a scale test. Its weaknesses are the per-cell constant and the 34 ops for a
title.

### 2.5 Panels and tabs (measured: macOS 1200x760 and iOS 390x844 headless; 20,000-line terminal, 2,000-line diff, 5,000-line file)

| Action | ops | commits | mountItems | layouts |
|---|---|---|---|---|
| Baseline tab switch (light tabs; the fixed part is tab chrome) | 363 | 2 | ~235 | ~150 |
| Switch to terminal | 363 | 2 | 1,633 | 601 |
| Switch to changes (2,000 lines) | 364 | 2 | 2,190 | 1,905 |
| Switch to file (5,000 lines) | 364 | 3 | 2,234 | 906 |
| Open terminal (first mount, host tail replayed) | 351 | 5 | 2,803 | 1,208 |
| Open changes | 708 | 8 | 4,907 | 2,164 |
| Open file | 615 | 6 | 3,697 | 926 |
| Close then reopen changes | 1,113 | 9 | 6,064 | 1,600 |
| Close file / reopen file | 175 / 552 | 3 / 5 | 576 / 3,053 | 25 / 1,378 |
| Phone: open terminal / changes / file panel | | | ~2,974 / ~4,151 / ~2,241 | |
| Phone: Back with all of them resident | | | 777-1,318 | |
| Terminal receiving 400 lines/s for 2 s | | 40 | 4,480 (+800 text measures) | identical whether hidden or shown |

What the code does (read):
- nsh's `DockArea` mounts every panel of every group and hides inactive ones with `display:none` (`dock/tab_group.rs:218-236`).
  So every opened tab of the shown conversation is live: its effects, its output subscription, its chat lease.
- A conversation switch swaps the layout, so panels of the other conversation unmount, **except** browser panels of the last
  `parkedSlots` conversations (3 on desktop, 1 handheld) which are moved to a closed left dock and kept mounted (`dock.tsx:59,
  92-107, 149-152`). The bound counts conversations, not panels: a conversation with six browser tabs parks six WebKit views.
  `visited` grows without bound (cheap).
- The phone panels page mounts every panel of the page with `display:none` plus the parked browsers (`phone.tsx:151-164`), all
  behind the conversation.
- Crossing the stacked breakpoint remounts every panel (`dock.tsx:403`, `<If when={stacked()} else={<Dock/>}>`).
- What a hide keeps as data: terminal id (Storage `terminals`), last browser URL (`pages`), file `{path,line}`, changes
  `{path?,turn?}`. Lost on unmount: terminal scroll/selection/alt-screen, browser history/scroll/forms, file scroll and selection
  and Source/Preview toggle, diff scroll/collapsed files/whitespace flag/pane sizes, files-tree expansion/selection/filter.
- Hidden panels still do work: terminal feed and a commit per chunk (measured), changes refetch on turn end (`changes.tsx:108`) and
  a `turnPatchText` recompute per streamed chunk for a turn panel (`:117-125`), files refresh and a debounced search effect, and
  one lease per plan/subagent/delegated panel.

### 2.6 Navigation today (read)

- `pages = createNavStack([home])` (`nav.ts`); Settings is a window on desktops (`systemWindows`) and pages pushed over the shell
  elsewhere. `setRoutes([home, settingsList, ...])` keeps home mounted. `shown` is already a signal: opening a session sets it.
- The conversation does **not** survive that signal: `workspace.tsx` renders `<Conversation host={untracked(host)} id={untracked(session)}/>`
  per session, so a switch disposes and rebuilds the whole subtree (messages, scroll, composer). `prefetchNeighbours()` only warms
  data. (The in-flight pass reuses one instance; this document assumes that lands.)
- Sidebar: one view in `SessionsDrawer`, the drawer's layer stacked and the frame beside the stack wide (one wrapper that
  restyles with `stacked()`), so crossing the breakpoint builds no sidebar. (Earlier: two mounts, one per room.)
- The edge page (`ui/edge-page.ts`) is already native-grade: one `AnimatedValue`, a `pan` bound on the UI thread, a spring on
  release, `BackHandler.on("progress")` for Android predictive back, no per-frame JS.
- Settings: each route is a `NavPage`; wide shows list and section side by side.

## 3. What nsh gives us (and does not)

Read from `nsh-js/core/platform` source and `.nsh/types`.

| Capability | State in 0.9.0 |
|---|---|
| `NavStack` / `NavPage` | Real `UINavigationController` on iOS (swipe back from UIKit's own recognizer, plus content-pop on iOS 26; `popOnSwipe`/`popOnBack` are props read synchronously, "never from JS"); on Android a Java `StackBox` (covered screens `GONE`, push/pop a `ValueAnimator` over `translationX`, predictive back via `OnBackAnimationCallback` on API 34+ driving `stack.backProgressed` on the UI thread, JS only if the app registers `BackHandler.on("progress")`). Linux/macOS/Windows: no native controller; core supplies 300 ms slide / 200 ms fade / 0.3 parallax / 12% dim; only the top screen is visible; back by key or mouse button, **no touch swipe-back on desktops** |
| Pages under the top | **Stay mounted** (JS, effects, views) while on the stack; cleaned up only when the route leaves the stack. `setRoutes` keeps a page and its state when the route **value** is the same |
| Tabs | `TabBar` is only the bar (UITabBar / Material); content is the app's. Docs recommend one stack per tab, all kept mounted, hidden with `display:none` |
| Keep-alive, prerender, suspend of a hidden subtree | **None.** `display:none` is the only hidden mechanism; it zeroes layout and culls list children, but effects, timers, native web views and terminals keep running |
| Animation graph | JS declares values/nodes/animations once; **nsh's own Rust evaluator** steps them per display frame on the UI thread (`CADisplayLink`, `Choreographer`, GTK frame clock) and writes view properties. No per-frame JS. It is not Core Animation / RenderNode compositor animation: on Android a float array crosses JNI per frame (not measured). Animatable: opacity, transforms, background, border, text colour, canvas/slots, gesture/scroll/pan values |
| `LayoutAnimation`, `animateLayout`, style `transition`, keyframes | Stepped by the desktop frame clock; on iOS other transitions are Core Animation's. Relayout per frame is heavier than transform/opacity |
| Shared element | `sharedElement`/`sharedBounds`/`sharedTransition` props exist; `zoomTransition` is iOS 18+ only; pairing across a keyed child swap in one page is undocumented |
| `lifecycle()` | `active`/`inactive`/`background` |
| Memory pressure | **Not exposed to JS.** iOS observes `didReceiveMemoryWarning` and Android `onTrimMemory`, and only drop image caches |
| `WebView` | Created at mount (WKWebView / `android.webkit.WebView` / WebKitGTK), **destroyed on unmount** with its history. No detach, pool, park, snapshot or history export. Only `src` can be data. `display:none` unmaps and throttles it but it stays alive. Some props (`incognito`, `zoomable`) are creation-only |
| `Terminal` | Emulator is a Rust object per element, in the UI process (`nsh-base term/emulator.rs`, `vte`). No serialize/snapshot. `TerminalRef`: `write`, `write_bytes`, `reset`, `text()` (plain), `focus`. Scrollback prop (default 1,000, Koi does not set it). Restore is only replaying bytes (Koi replays a 64 KiB tail) |
| `Editor` / `DiffView` / `List` | Restorable through refs: Editor `scrollOffset/setScrollOffset`, `selections/setSelections`, `scrollToLine`; DiffView `scrollOffset`, `selectedLines`, `scrollToFile`, `toggleFile`; List `initialScrollIndex`, `measureScrollPosition`, `scrollToIndex(index, viewOffset)`. `TextView` selection is not restorable |
| `List` | Core decides cells (1 viewport overscan); sparse prefix-sum size tables (a 1,000,000-row list allocates nothing unmeasured); `estimatedItemSize` default 50; cell body runs **once** per cell, a rebind sets the index signal. A **reused list does not recycle cells across non-matching keys** (wholesale `each` replacement creates all rows anew; Koi upstream ledger) |
| Closed `Dialog`/`Sheet`/`Popover` | Whether closed content stays mounted is undocumented; Koi wraps in `<If>` |

## 4. Principles

1. **The model is data; views are windows onto it.** Nothing a user is not looking at is a view, an effect or a subscription.
2. **Four lifetimes, each bounded and separate**: *summary* (a row, all sessions), *held* (messages in JS, a few sessions, by
   bytes), *live* (a followed stream, at most what is on screen), *view state* (scroll, selection, disclosure: tiny, many).
3. **Cost is O(visible), whatever the depth.** Collapsed tool rows and agent subtrees are summaries; heavy bodies are fetched,
   parsed and drawn only on expand.
4. **A switch is a data swap on a mounted shell.** Desktop: one conversation (plus docked subagent views of the shown session).
   Phone: one session page. Anything else is plain data.
5. **Subscribe by view, not by session.** A mirror's stream follows a view and ends with it.
6. **Move work to Rust only where the data already lives in Rust.** Move the *search*, not the *text*.
7. **Frequent switches are instant; infrequent ones transition** (Emil/nsh Motion: keyboard-driven and high-frequency changes get no
   animation). Transitions run on the animation graph or the native controller, never with per-frame JS.
8. **Hybrid, not a tradeoff** (user, 2026-12-11). Never pick between "hidden costs nothing" and "showing is instant": get both.
   What may be shown next stays mounted but **frozen at its source** (its inputs snapshot on hide; no reactive update reaches
   it; on show the latest applies once, a terminal's buffered output as one chunk). What is less likely is unmounted to data
   and **prewarmed on intent** (a resting pointer, keyboard focus, a shortcut's target) before the switch commits. Bounds come
   from `budgetsFor` (data source). One mechanism (`freezeWhileHidden`) serves sessions, panel tabs and pages alike.

## 5. Target architecture

### 5.1 Data model: the store and its tiers

```
Summary   Map<sessionId, Signal<SessionSummary>>   all sessions, ~200 B each: id, title, workspace, agent, status,
                                                    updated, unread, needs: NeedCounts, background: n, hasMessages
Order     Signal<readonly SessionKey[]>            per list (workspace group, archived, search): ids only
Held      LRU<sessionId, Chat>                      messages window; bounded by BYTES (not count); the shown session is pinned
Live      Set<followId>                             streams being followed, owned by a view lease
ViewState Map<sessionId | panelKey, State>          scroll anchor (row id + offset), disclosure (open row keys), draft,
                                                    panel scroll/selection; tiny; LRU by count; Storage-backed only if worth it
```

- **Keyed selectors.** A row reads `summary(id)()`, never `sessions().find`. `sessions()` stays for list order and for the
  few whole-list consumers (search, drawer), which are not per-row. Per-row derived values live on the summary (`needs`,
  `background`), computed once by the host when the thing changes, not re-derived by each reader.
- **`needs`** (pending approvals/questions) is an index the host updates when a part changes state, with the owning run path,
  so the sidebar badge, the shown session's dock above the composer and a parent's view of a child's request read it in O(1).
  `pendingIn`'s scan over all parts goes away. (Pattern: opencode `session-request-tree`, T3 `ChildThreadApprovals`.)
- **Held window by bytes.** The held window is capped by serialized bytes with a floor of the last N turns; the cap is a
  constant tested in `memory.test.ts` form. Reason: the 256 MB wall and the 0.26 us/object GC cost; strings are cheap for GC,
  small objects are not, so the cap counts both bytes and parts.
- **Store-side previews.** `koi-store` already sees the full JSON on `save`. It writes tool bodies over a threshold (32 KB, the
  T3 detail cap) as a *preview* in the message payload plus a body in a side table keyed `(session, message, part)`; the
  payload carries `{preview, bytes, truncated}`. The UI draws the preview; **expand** fetches the body (`Later`) and
  draws it. Live command output is a separate follow, opened only while the row is expanded. (Patterns: T3 `getTurnItem` and
  `subscribeCommandOutput`, opencode `tool-output.ts`.) This makes held memory O(parts), not O(bytes), and the page 1 MB cap
  rarely binds. No migration: a changed schema drops the old database (`state.md`).

### 5.2 Transcript projection: rows, not messages

A pure projection (`turnsOf` and `foldTurn` already do the first half) from held messages to **rows** with stable keys:

- `Turn` row: prompt, summary line, status, counts. Cheap (fixed height known when collapsed).
- `Work` row: one row for a run of tool calls (already: more than 8 mount as one), with counts by kind, failure and live flags and
  a **fixed collapsed height** (T3: fixed sizes keep upward scroll from jumping; Koi's `estimatedItemSize` must then be the
  real collapsed height).
- `Agents` row: the subtree as a summary (counts, status, last tool). Expanding mounts its tool rows; opening an agent *docks* it
  (a view that follows the run's stream); a child's pending request surfaces through `needs`, not by mounting it.
- `System` rows: compaction, steering, wake, queued prompt each with an own cheap view; heavy body behind expand.

Projection is **incremental from the first changed index** (T3 `createThreadFeedCache`, opencode `reuseTimelineRows`): a chunk
touches the streaming turn only, so a streamed token costs O(1) rows regardless of turn count, agents or depth. The `RunIndex`
is maintained per message (inserted when a message is appended or replaced), not rebuilt per array.

Row bindings read **their own** key: `open(rowKey)` (a keyed disclosure store, not a record in one signal), `isLast(rowKey)`
(already done via `lastKey`), `run(runId)` from an index. A row subscribes to nothing session-wide.

### 5.3 Views

```
Shell (mounted once)
  Sidebar        List of Summary ids; row = f(summary(id)) only; <= ~30 mount items per cell (now ~95)
  Main
    Conversation (ONE instance; id is a signal; a settle gate hides it until the first page is positioned)
      Header      f(summary(shown))
      Transcript  List, keyed by (sessionId, rowKey); window = last K rows + pages on demand
      Dock        needs for the shown session's tree (above composer)
      Composer    one instance; draft is data keyed by session id (already so)
    DockArea     panels of the SHOWN session only (see 5.5)
  Overlays       created on open, destroyed on close
```

- **Switch** = `shown.set(id)`. The Conversation re-reads `Held(id)` (page from the store: 0.5 ms native + 0.5 ms parse for 48
  rows), restores the *view state* (anchor row + offset; T3 stores the same: row id plus offset, LRU 100), and drops the old
  session's follow. A reused `List` does not recycle cells across non-matching keys (upstream), so the first page is a fresh
  mount of ~7-10 turns; the chrome (~4,000 ops) is what a reused instance saves.
- **Settle gate**: the Transcript is `opacity: 0` until positioned, with a bounded timeout (T3 1 s, opencode 3 s). A cold session
  with unknown heights renders the cheap tail first. Heights of recently seen sessions are kept as view state (opencode keeps 16
  measurement snapshots; Koi keeps more because it is numbers).
- **Subagent views** of the shown session are docked panels that follow their run; a nested run opens in the same dock.
- **Phone**: exactly one session page (see 5.4); a panels page is a second page. No page keeps a second Conversation.
- Rows in the sidebar, the drawer and Settings are read-only projections: no row owns state (cells are recycled).

### 5.4 Navigation: a switch is a data swap with a native transition

**Model.** Routes are *kinds*, not instances. Pages are constants whose content is a function of data:

```
phone (stacked):   [ sessions ]  ->  [ sessions, session ]  ->  [ sessions, session, panels ]  ->  settings pages ...
desktop / wide:    shell; settings = a window (systemWindows) or pages when not
```

- The `session` route value is **one constant** (`{name: "session"}`). `setRoutes` keeps a page whose route value is equal, so
  the page, its Conversation and its composer survive; switching sessions while on it is `shown.set(id)` and pushes nothing.
  Choosing a session from the sessions page does one **push** (native `UINavigationController` push on iOS, `StackBox`
  slide on Android), the back swipe is UIKit's interactive pop (iOS) and predictive back with UI-thread progress (Android).
  The pop reveals the sessions list in its mounted state (pages under the top stay mounted: keep the list virtualized and cheap).
- (Superseded by the **Decided** note below and built in Stage 8: no drawer remains.) The old `SessionsDrawer` was Koi's own gesture (side sheets cannot follow the finger; upstream #5518). Decision to be
  made with the design owner: on phones either keep the drawer over a single page, or make the sessions list the root page of the
  stack (iOS-native). Both fit the model; the stack route is the only one that gets the system interactive pop for free.
  Either way, the drawer's content must not mount per open (it is a list of ids: keep it mounted in the hidden state, cull by `display:none`).
- **Decided (user, 2026-12-11):** the phone keeps the gesture: a swipe from the leading edge on the session reveals the
  sessions, with Koi's effect (the page's blur and tint following the finger). Under it, the navigation is the platform's:
  the sessions list is the stack's root page and the session is pushed on it, so the swipe is UIKit's interactive pop on iOS
  and predictive back on Android, driven by the system, with Koi's effect bound to the transition's progress. Stage 8 builds
  this; where nsh cannot bind an effect to the system transition's progress, log it upstream and keep the native pop.
- **Tabs in a panel group, panels page on phone**: switching a tab is data (`active key`), the other tabs' content is not mounted
  (5.5). The panels page is one route; its content is the active panel only.
- **Settings**: one route kind `settings` with `section` as data, wide shows list + section side by side; the stacked section
  page is the same constant page with a different `section` (no per-section subtree kept mounted; sections are cheap forms).

**Transitions by axis** (decision axes: space class, input, platform class, OS, settings, state):

| Axis value | Session switch | Page push/pop | Panel tab switch |
|---|---|---|---|
| Stacked, iOS | none inside the page; push/pop = `UINavigationController` (interactive, system) | native | n/a (one panel page; tab = swap) |
| Stacked, Android | none inside; push/pop = `StackBox` + predictive back | native, UI thread | same |
| Wide, any OS, pointer/keyboard | **instant** (keyboard-frequency); pointer click: 120 ms opacity dissolve of the transcript through the animation graph (one `AnimatedValue.set`, no per-frame JS), only when the previous one finished | no stack | instant; the active tab indicator slides (already) |
| Reduced motion | instant | system | instant |
| Desktop touch | pan handled like pointer; no swipe-back on desktops (nsh gap) | Escape / back key | |

Rules for transitions: never animate layout of the transcript (relayout per frame is heavy; opacity/transform only); the
single composer persists, so no cross-session shared-element is needed (that item stays in the ledger for a future redesign).

### 5.5 Tabs and docks

The dock mounts only what is **front** in its group, plus a bounded **keep-alive set** of the kinds that cannot be rebuilt
cheaply. Everything else is data.

| Kind | Hidden tab | Session not shown | State as data (restored on mount) |
|---|---|---|---|
| terminal | unmounted (a hidden terminal costs the same feed work as a visible one: measured 40 commits / 4,480 items per 2 s). The host's PTY keeps running; the host's tail is the data | unmounted | terminal id; set `scrollback` explicitly; replay tail on mount. Risk: a 64 KiB tail can cut a full-screen app mid-escape; if that is observed, the terminal joins the keep-alive set |
| browser | **keep-alive set**, bounded globally (see below) | keep-alive set | last URL (`pages`); scroll via `evaluate("scrollY")` on eviction |
| file | unmounted | unmounted | `panelView[key] = {scroll, selections, source}` (Editor refs) |
| changes / diff | unmounted | unmounted | `{scroll, selectedLines, collapsed files, whitespace, pane sizes}`; query answer already cached 5 minutes |
| files tree | unmounted | unmounted | `{expanded, selected, query}` (listings re-read) |
| subagent / delegated / plan | unmounted; **the chat lease goes with the view** | unmounted | scroll anchor |
| launcher | unmounted | unmounted | typed text |

- **Keep-alive set for browsers**: a single global LRU of live browser keys, bounded by **panel count** (handheld 1-2, desktop 3-4) plus
  those front now. Eviction unmounts and keeps the URL. Drop the `parkedSlots` conversation-based window and the closed
  left-dock trick.
- `panelView` is a separate Storage record from `panels` (layout) so a scroll write does not rewrite the layout (`panels` is
  already debounced 400 ms). Written on scroll end and unmount; read after first layout.
- Phone panels page: render the active panel (and the browser keep-alive set) instead of every panel with `display:none`.
- The stacked breakpoint should not remount everything: the same panel keys are mounted in the new layout; the keep-alive set
  carries browsers across.

### 5.6 Sync: subscribe per view, send summaries

Channels (a mirror and the server agree on them; capabilities are negotiated in `hello`, unknown events advance the cursor
without breaking, as T3 does):

| Channel | Scope | Content | Lifetime |
|---|---|---|---|
| `summaries` | per connection | `upsert(id, summary)` / `remove(id)` events, keyed, with a sequence; `hello` carries a first **page** of summaries, the rest by cursor | the connection |
| `follow(session)` | per **view** | snapshot (bounded window by turns and bytes; previews, not bodies) then deltas by sequence; resume `afterSequence` with snapshot fallback when the gap is large | the view's lease; TTL 0 for the stream, a few minutes for the resume cursor |
| `follow(run)` | per docked subagent / delegated view | the run's own chat, only while docked | the dock |
| `needs(session)` | per connection | small records for pending interactions, for every session that has some | the connection |
| `body(session, message, part, revision)` | on demand | one tool body | one call |
| `output(run, tool)` | per expanded tool row | live tail, bounded (append / replace + truncated flag) | the expansion |

- Mirrors subscribe **per view**: the `chatLeases` mechanism exists (`connect.ts:67-75`); a lease is taken by the view that
  needs the stream (Conversation, a docked subagent), and a panel that is not mounted holds none. Today leases are per panel.
- Wire sizes: previews cap at 32 KB per body; a history page caps at 1 MB (already). A list change is O(1) bytes instead of
  O(sessions). `SessionInfo.queue` leaves the summary; queued prompts of the shown session ride `follow`.
- Server-side batching: coalesce streamed deltas in a short window (T3 50 ms, opencode 10 ms) so a 3 ms burst of tool input becomes
  one commit. Koi's engine already merges per turn; the wire needs it for mirrors.
- Mirror caches: bounded by bytes, evicted by LRU and on `lifecycle() === "background"`. A cached snapshot is labelled stale
  until a live resume (T3 does the same). When nsh exposes memory pressure (upstream), drop to the shown session.

### 5.7 What goes to Rust (`koi-store`, `ext/*`), and what does not

Move, in this order:
1. **Transcript search**, inside the store: scan or FTS5 on message payloads, returning `(session, message, snippet)` rows
   (an aggregate). Measured: 2.9 ms in Rust vs 89-551 ms in JS over 50 MB; sending the text costs more than the search.
   Today `ext/koi-find` is only path fuzzy-matching and the store has no text index.
2. **Write-time summarization** on `save` (the store already parses the payload): preview extraction of tool bodies over the
   threshold, per-turn counts and `needs`, the prompt preview (already, 240 chars), per-session summary columns so lists never
   parse JSON. Cost is a fraction of the SQLite write (0.03-0.05 ms measured per save).
3. **Heavy diffs** only (more than a few thousand lines or high edit ratio): async `Later` function returning hunks. Light diffs
   and `git diff` stay as they are.
4. Aggregates over many small objects (usage rollups, the prompt index) already live in the store; keep them native because JS
   holds ~400 B and ~0.26 us GC per object.

Do not move: JSON parse / validation (a structured return costs the same as `JSON.parse`; page instead), line splitting and
previews of outputs of 100 KB or less (0.004-0.4 ms in JS, below any round trip), per-row formatting, anything small and
frequent. Plain native functions block the JS thread; anything over ~1 ms is a `Later`.

### 5.8 Memory and eviction

- Held window: bytes cap (proposal: 48 MB total, the shown session pinned) with LRU; floor of the last 10 turns for pinned.
- Mirror caches: bytes cap, TTL, evict on `background`.
- View state LRU: 256 entries (numbers only).
- Browsers: global LRU as above; terminals unmounted while hidden.
- Memory pressure: not exposed by nsh (upstream). Until then evict on `lifecycle` change and on a timer, never on a signal count.
- The 256 MB heap wall exists in `nsh test` and embedded hosts: tests assert the held window stays under a test cap (64 MB) for
  the heavy workload.

## 6. References

### 6.1 T3 Code (`/var/tmp/koi-refs/repos/t3code`)

- **Switching.** One `Thread` route and one `ThreadScreenHost`; screen props are published to a tiny external store and one
  outlet reads them, so draft and live threads swap inside one native screen, keyboard host and editor. `ThreadFeed` renders one
  `LegendList` keyed by `dataKey={scopedThreadKey(env, thread)}`, reused across threads, hidden (`opacity: 0`) until positioned
  with a 1 s guard. Web keeps a module-level LRU of 100 remembered positions including disclosure state; **mobile remembers
  only the last-left thread** (row id + offset). No prefetch of thread detail.
- **Virtualization.** LegendList with `estimatedItemSize 180` (mobile), `drawDistance 500`, `maintainVisibleContentPosition`,
  `getItemType` per row kind, recycling. Rows: messages, work rows, **fold rows** (completed runs fold into "Worked for ..."),
  **work-toggle** groups (tool activity under one summary with hidden count and failure/live flags), activity groups. Collapsed
  rows get **fixed computed heights** so upward scroll does not jump. The feed is built **incrementally** from the first changed
  index. History pages: server-shaped windows (10 user turns / 75 items / 1 MiB; older pages 40 turns / 2 MiB; a jump page up to
  8 MiB), a velocity-aware auto-load state machine, gap rows with a load control.
- **Reactivity/state.** Effect atoms in families keyed by `env:thread`, idle TTL 0 for live threads, a 5-minute **resume cache**
  atom per thread (state + replay cursor committed together), a device cache (SQLite / files) written on a queue at most every
  2 minutes and not mid-run. A "quiet" structure atom ignores streamed text so approvals/status/run structure do not re-render per
  token. Handler props are made stable per thread key so controller re-renders do not re-render the feed.
- **Sync granularity.** One WebSocket per environment; `subscribeShell` (snapshot + sequence + deltas, deliberately partial:
  *missing is not deleted*, older settled threads are fetched on demand) and `subscribeThread` per mounted thread with
  `afterSequence` and capability opt-ins (bounded snapshot, deferred turns, compact items, dedup, text deltas). Wire strips raw
  command output and file-change bodies from snapshots; previews of 200-320 chars with `getTurnItem` by item revision; detail strings
  capped at 32 KB, 256 KB on demand; **live command output is a separate subscription opened only while the row is expanded**,
  server-bounded (64 live / 16 finished). Live batches coalesce in a 50 ms window. CI enforces wire-size budgets and a simulator
  benchmark (commit counts, heap growth per switch, soak, A/B).
- **Navigation (mobile).** React Navigation native stack; two intents: *select* replaces the detail, *drill in* pushes (lint forbids
  navigating to Thread). Native tabs with retained slots. `apps/mobile-nitro` moves keyboard avoidance (`keyboardLayoutGuide`
  inside the keyboard animation), a self-scrolling native diff, a C++ highlighter and a markdown renderer native; its README gives
  no numbers.
- **Navigator.** Mobile has no user-message scrubber (only a jump-to-message request from search/citations). Web has
  `TimelineMinimap`: one mark per user message with the last assistant sentence as preview.
- **Subagents/approvals.** Subagents are `activity-group` rows, opened as their own thread view; settled bodies are previews fetched on
  demand; idle children are excluded from the shell. Approvals/questions are **docks above the composer**, with child approvals
  surfaced in the parent.
- **Adopt**: one reused list keyed by data; separate subscription lifetime from cache lifetime; server-shaped bounded snapshots +
  previews + body-on-demand + live output on its own channel; capability negotiation; fixed collapsed heights; quiet structure;
  docks for approvals; partial shells; budgets in CI.
- **Do better**: keep the *disclosure and scroll* of many sessions on mobile (T3 loses it); add a prompt scrubber that works from
  the summary before history loads (Koi already has `turn-scrubber.tsx` and `prompt-index.ts`); prefetch the cache read on row
  press-down; split what T3 keeps in 5,000-line files; get the UI-thread guarantees nsh gives natively.

### 6.2 opencode (`/var/tmp/koi-refs/repos/opencode`)

- **Switching.** An LRU of **16 rendered timeline views**, each its own Solid root, **inactive views freeze their inputs** and stop
  heavy work (hidden shell stops polling, `measureElement` returns cached sizes, `scrollToFn` is a no-op). A separate LRU of 16
  **virtualizer snapshots** (row measurements, tool open/closed state) survives view disposal. Cold mounts are hidden until measured
  (3 s bound). Data retention is separate: transcripts for open tabs plus the **3 most recently viewed** root sessions, others evicted.
- **Virtualization.** `@tanstack/solid-virtual`, overscan 2, rows are a **projection** (user, assistant part, thinking, notice, gap,
  error) with `PartGroup` grouping (read/search runs, files, events, subagent, thought) and `reuseTimelineRows` for stable identity.
  Server truncates tool output at 2,000 lines / 50 KiB and keeps the full file 7 days; inline `data:` payloads dropped before
  entering the store; shell output fetched by cursor with a bounded cache (32 outputs x 64 KiB).
- **Reactivity.** One normalized Solid store keyed by session with a per-session id-to-index map, mutated with `produce` so a delta
  changes one text or tool node; events for sessions not loaded are **dropped**; bounds everywhere (16 views, 16 snapshots, 3
  transcripts, 512 deleted ids, 200 child sessions).
- **Sync.** One global SSE stream per server (not per session), events batched in 10 ms inside `batch()`, part-level deltas plus
  `*.ended` carrying full text to reconcile; keepalive 15 s, idle watchdog 45 s; a reconnect re-hydrates active sessions and
  re-syncs loaded ones. History is cursor-paged newest-first (20), with bridge pages to close gaps. Permissions/questions are docks
  above the composer, found anywhere in the root session's descendant tree.
- **Adopt**: three separate lifetimes (data / view / measurement); drop events for unloaded sessions; truncate at the producer;
  small tested state machines for cold-mount, history, reconnect; request-tree surfacing; 10 ms batching.
- **Do better**: opencode keeps up to 16 live views and one global stream every client receives; Koi should keep **one** view and
  data-only snapshots for the rest, and send full deltas only for followed sessions with summaries for all.

### 6.3 noop (`/var/tmp/koi-refs/repos/noop`)

An NSH TSX app (the same stack as Koi): one chat feed of a single owner with a team of agents, so there is no thousands-of-sessions
problem; its value is as an NSH `List` usage reference.
- **Switching.** One `List` for the main chat and every channel; switching changes a `scope()` signal and `shown()` recomputes, an
  effect resets `atEnd` and calls `scrollToEnd`. A task page is a `NavPage` with its own `List`. A 16-entry `docCache` makes
  returning to a report instant.
- **Virtualization.** NSH `List` with `keyExtractor`, `estimatedItemSize 120`, `alignment="bottom"`, `maintainVisibleContentPosition`.
  Window by count: newest 200 rows with a "load earlier" row that raises the limit; `createTimelineWindow` keeps the **window start
  fixed on appends** so `List`'s measured range stays valid; arrival animations only for fresh keys; row objects reused by key.
- **State.** Hand-rolled `signal`/`computed`/`effect`; one `events` signal merged and re-sorted per event (O(n)). No per-session
  store, no eviction beyond bounded caches.
- **Sync.** `GET /api/feed?since=` newest 300, `WS /api/stream` whole events; ping 25 s, stale check 60 s, catch-up on foreground.
  No keep-alive found; `NavStack` page lifetimes were not read.
- **Adopt**: the fixed-start window, row-object reuse by key, fresh-only entrance animation, `viewabilityConfig` with a minimum
  time for read tracking.
- **Do better**: per-session append-only arrays + id index (not one re-sorted array); interest-based subscriptions.

### 6.4 What Koi does better, by design

- Interest-based: full deltas only for the **followed** view(s) and `needs`; summaries for the rest (neither opencode nor T3 does both).
- Native grade: the transition and back gesture run on nsh's UI-thread animation graph or the platform navigation controller
  (T3 uses React Native screens; opencode is a webview).
- Local-first: summaries and previews written at store time in Rust, so even the mirror pays no parse cost for sessions not viewed.

## 7. Rules for writing Koi UI (checklist)

1. A view reads one session by **key** (`summary(id)()`); never `sessions().find`, `.filter`, `.map` inside a row, a cell or a
   per-row computed. Add the derived value to the summary instead.
2. No `computed` or `effect` per row of a list that can grow. A cell body runs once and is recycled: derive in a binding or take
   a **keyed selector**. Count the nodes your component creates and write the count in its header comment.
3. A signal read by N rows must have an output proportional to its change: use per-key signals (a `Set` of ids is read by one
   binding per row; a signal per key is not). Never put per-row state in one record signal that every row reads.
4. Per-row state (open, selected, anchor) is **data keyed by row key** in a bounded store; cells keep none.
5. `untracked` for reads that must not subscribe; slice data before a row (`rowData(id)`), do not hand a row the whole array.
6. A chunk of a streaming message may change only the streaming turn's rows. Test it: `workCounts().ops` for a chunk is constant
   in turns, agents, depth and tool count.
7. Heavy content (tool output, diffs, file reads, agent subtrees) is a **summary until expanded**: the preview is in the row, the
   body is fetched and parsed on expand, and drawn in a virtualized view.
8. Nothing hidden runs: a hidden tab, closed overlay, a session that is not shown holds no effect, timer, lease, stream or
   native view, except entries of a named, bounded keep-alive set.
9. A subscription is owned by a view lease and released with it; a panel that is not front holds none.
10. Every map, cache, LRU states its bound in **bytes or entries**, and its eviction test exists (`state.md` rule).
11. Anything over ~1 ms in Rust is a `Later`; do not send large strings across to ask a small question; return aggregates, not
    rows; page everything above 100 rows.
12. Transitions use the animation graph or the native controller with the value set once; never JS per frame; instant for
    keyboard-frequency switches; honour reduced motion.
13. Every list/page/dock state change has a `workCounts` budget test (ops, mountItems) in the preview; a stage is not done
    without its numbers.
14. Wire events carry keys and previews; adding a field to a list event requires a size budget update.

## 8. Staged migration plan

Each stage is independently landable, has a test that fails before it, and states its expected gain. The stages overlap in
files with the in-flight pass (`conversation.tsx`, `host/*`, `sync/*`, `panels/*`, `workspace.tsx`); coordinate on that pass.
Ordering is by measured payoff and by risk (a hard failure ranks above a slow path).

**Stage 0. Budget tests (no behaviour change). Done (2026-12-11),** landed with the stages it measures: `src/sync/wire.test.ts`
(`countingLoopback`), `src/conversation/chunk-budget.test.tsx`, `src/conversation/switch.test.tsx`, `src/host/memory.test.ts`,
`src/host/heavy.test.ts` (`heavySession` in `long-sessions.ts`), `src/panels/dock.test.tsx`, `src/sidebar/row-budget.test.tsx`. Add scratch-turned-permanent tests: wire bytes per event vs sessions
(`src/sync/*` loopback counter), chunk ops vs agents/depth (`src/conversation/`), mount items per switch, held-bytes cap
(`src/host/memory.test.ts`), tab switch counts (`src/panels/dock.test.tsx`). Gain: every later stage has a number. Files:
`src/sync/testing.ts`, new `*.test.ts(x)` beside the code, `src/host/long-sessions.ts` (add a `heavySession` builder: tools x
kinds x agents depth x pending x system).

**Stage 1. Sync: keyed summary events, previews, no whole lists.** `lists` events (`serve.ts:41,57`) -> `upsert/remove` by id
with sequence; `hello` first page + cursor; `SessionInfo.queue` out of the summary (queue rides `follow`). Files:
`src/sync/protocol.ts`, `serve.ts`, `connect.ts`, `registry.ts`, `src/host/sessions.ts` (summary shape), tests
`sync.test.ts`, `registry.test.ts`. Gain: bytes per list change from 37.8 KB (201 sessions; ~940 KB extrapolated at 5,000) to
under 1 KB, and `hello` from O(sessions) to a page. Test: bytes per event constant in session count.

*Stage 1 result (implemented; the Stage 0 wire budget is `src/sync/wire.test.ts` with `countingLoopback` in `src/sync/testing.ts`).*
Protocol 2 (`protocolVersion`): a host and a device that differ fail the `hello` with "This Koi speaks protocol N but the
host/device speaks ...", and the registry stops retrying that machine (Reconnect tries again). `lists` is gone:
- `upsert(seq, summary)` / `remove(seq, id)` by session id, archived included; the host diffs by object identity, then by the
  summary's JSON, so a queue-only change is no summary change. `workspaces` is its own whole event (small). A mirror that sees a
  skipped `seq` reads the summaries again (`summaries()` with no cursor, a fresh snapshot, dropping what the host no longer lists).
- `hello` carries workspaces, `seq` and the first page (64 summaries) plus `next`; `summaries(cursor)` reads the rest. **The sidebar
  needs all summaries** (it groups by workspace, sorts by `updated`, searches, counts), so the mirror reads the remaining pages in
  the background after connecting instead of on scroll: the cost moves from one frame of O(sessions) to 64-summary replies
  (13.7 KB each at most), and the first paint needs only page one. True on-demand paging needs the sidebar to group on the host
  or to query (left for Stage 7/9).
- `SessionInfo.queue` is not in `SessionSummary` (`host/sessions.ts`); the summary carries `queued` (a count). The queue rides
  `resume` and a `queue` event for followed chats; a mirror's unfollowed sessions show `queue: []` and `queued: n`. Delegation
  (`follower.ts`, `service.ts`) reads `queuedOf`, which works for both.

Bytes written by the host (UTF-8, loopback, 20 workspaces; a session summary is ~210 B):

| | 20 sessions | 200 | 2,000 |
|---|---|---|---|
| list event, before (the whole list) | 4,586 | 42,687 | 429,088 |
| list event, after (a title / status / new session / removal) | 228 / 247 / 225 / 37 | 229 / 248 / 225 / 37 | 230 / 249 / 225 / 37 |
| list event after a 2 KB queued prompt | 243 | 244 | 245 |
| `hello`, before | ~4,800 | ~42,900 | ~429,300 |
| `hello`, after (first page) | 4,386 | ~13,800 (first page; not re-run at 200 after the page went to 64) | 13,769 |

At 5,000 sessions a list change is the same ~230 B (before: ~1 MB). Remaining O(sessions) work: the host's diff walks the
list per event (identity comparison only for unchanged sessions), and the mirror rebuilds its sessions array per event
(cheap, no JSON); both are in JS, not on the wire.
**Stage 2. Held window by bytes and store-side previews.** `koi-store` writes tool bodies over 32 KB as preview + side-table body
(`ext/koi-store/src/database.rs`, `schema.sql`; schema version bump drops the old database), `host/messages.ts` and `session-store.ts`
carry `{preview, bytes}`; held cap by bytes in `sessions.ts` `evict`; `body()` RPC in `sync/rpc.ts`. Files: also
`conversation/tool-views.tsx` (`look` on preview; fetch on expand). Gain: removes the 256 MB crash class (300 turns x 15 tools x
100 KB), held memory O(parts), the 1 ms/MB parse and 3 ms/MB validate for pages dominated by output. Test: heavy session under
a 64 MB test cap.

*Stage 2 result (implemented; `src/host/heavy.test.ts`, `ext/koi-store/src/index.rs` and the store tests in `database.rs`).*
Schema version 6 (a version 5 database is emptied and made anew, no migration). On `save`, `koi-store` reads each message
(`index::analyze`, serde_json): a tool call whose `output`, as JSON, is over 32 KiB is stored as a **preview of the same shape**
(each string past 8 KiB keeps its first 6 KiB and last 2 KiB around a `… N bytes left out …` line, 1 KiB and 128 B if the preview
is still over 32 KiB) with `body: { bytes }` on the part, and the whole output JSON goes to `part_bodies (scope, session,
ordinal, part)`. The preview keeps the tool's own shape, so every view that reads `part.output` draws it unchanged. A message saved
again as a page returned it (marker present) leaves its body row alone; a rewrite or truncation drops the rows of parts the message
no longer has. `body(scope, session, message id, part)` reads one.
- `session-store.ts`: `page()` fills the marker to `ToolBody { bytes, message, part }` (`host/messages.ts`, `ToolPart.body`) and
  returns each message's stored size; `save()` returns the digest and the sizes written. `Host.body` -> `Remote.body` over sync,
  **protocol version 3** (a device and host that differ refuse each other, as in Stage 1).
- `sessions.ts`: each `Entry` keeps `sizes` (bytes per held message); `SessionsOptions.heldBytes` (default `Budgets.heldBytes`: 48 MiB
  on this machine, 16 MiB over the wire) lets `warmUp` drop the least recent warm chats while their bytes pass the cap, as it
  does while their count passes `warm`. Pinned (read) chats are never taken.
- UI: `tool-views.tsx` `look` wraps the detail of a call with a body in `WholeOutput` (`conversation/tool-body.tsx`): the preview
  at once, with "Showing the start of 90 KB. Loading the rest…"; the row's detail only mounts when it is opened, so the
  `resource` that asks `Host.body` runs on expand, and the whole output draws in the preview's place (the same view, `look` on
  the call with its whole output). Closed, it holds nothing of the body.
- Measured, headless Linux, `seedBusy(300 turns)` = `busySession` defaults (15 calls per turn, 3 of them 100 KB, 3 nested-agent
  outputs of 20 KB, the rest 5 KB: 101.7 MB as the script holds the transcript; the literal 300 x 15 x 100 KB would be 450 MB):

  | | before (read, not re-run: the rates of 1.4) | after (measured) |
  |---|---|---|
  | Bytes a full scroll to the first turn parses | 101.7 MB (the whole transcript as stored) | 30.4 MB over 33 pages (largest 0.9 MB), 6,444 parts |
  | Held at open (newest page) | up to the 1 MB page cap, of whole outputs | 0.9 MB |
  | Resident (`RssAnon`) growth: open / full scroll | not measured | +2.7 MB / +10.6 MB over the stored database |
  | Walk time, 33 pages, includes a `JSON.stringify` of each in the test | 1 ms/MB parse + 3.3 ms/MB validate = ~440 ms | 352 ms |

  What stays inline: a call whose output is under 32 KiB (the 20 KB and 5 KB ones), so the light session is 30% of the raw one,
  not 3%. A 64 MB held cap and a walk of the whole transcript both fit (30.4 MB walked in all; 0.9 MB held). The old 256 MB
  heap failure came from holding whole outputs: no script string of a body is held now unless its row is open.
- Not done: a tool call's **input** over 32 KiB (a Write of a large file) stays inline; `countsOf`/`diffs` of a previewed edit read
  the preview; `host/history.ts` (a harness's history rebuilt from the store) reads previews; a mirror's own caches have no byte
  cap yet (Stage 6); the message streaming now is saved whole at each checkpoint (O(message), unchanged).

**Stage 3. Chunk cost O(1).** **Status: done for (a), (b), (c), (d), (e)** (2026-12-11; the turn grouping, the keyed lookups and the turn edges 2026-12-11, later). Budget tests:
`src/conversation/chunk-budget.test.tsx` (core ops for one chunk, 30 turns x 3/10/40 agents, 3 vs 300 turns, depth 12 with
asks) and `src/host/chat-index.test.ts` (replies read per chunk, wakes per reader; both fail on the old code). Builder:
`heavySession` / `seedHeavySession` in `src/host/long-sessions.ts`.

Measured, headless, before to after (median over 9 chunks, less the idle press, 30 turns held):

| | before | after |
|---|---|---|
| chunk ops, 3 / 10 / 40 agents per turn | 232 / 820 / 2,388 | 8 / 8 / 8 (mount items 2, commit 1) |
| chunk ops, 30 vs 300 turns (3 agents) | 232 / 232 | 8 / 8 |
| chunk ops, 12 agents, depth 12, 20 asks | 260 | 8 |
| index work per chunk at 300 turns (3 agents, 3 asks) | 4.1 ms (RunIndex + pendingIn from the list) | 0.13 ms (includes publishing the reply) |
| replies read per chunk by the run and needs indexes | all held | 1 each, at 30 and at 300 turns |

Cause of the 50-60 ops per agent: not a binding. Every `AgentsRow` / `WakeDivider` `agentsOf` computed read `chat.messages`
(and `chat.messages.at(-1)`, `sessions()`) and so re-ran on every chunk; each re-run re-subscribes its reads, and those
re-subscriptions are the core ops (with the row's view disabled and the computed kept, the ops stayed; with the computed
stubbed they fell to 7). `nsh test --trace` prints mount items only, not ops, so this was found by instrumenting and stubbing.

What changed:
- (a)(b) `RunIndex` (`host/messages.ts`) is incremental (`advance(next, changedIndexes)`, no `lastIndexOf`; rebuilds only when
  a reply goes or the first-appearance order moves). The chat owns a `ChatIndex` (`host/chat-index.ts`) advanced in the same
  batch that publishes the list (`chat-state.ts` records the replaced places). `LiveRuns` gives a per-run signal: a view
  reads `get(id)` / `kids(id)` and wakes only when that run changed. `agentTree` takes a `RunSource`; `sessionRuns` layers
  replies the session does not hold (`Older`). `sessionAgents` in session-link is replaced by the delegated-session index
  (`delegatedAgent`); the panels' one-shot `suggest` still uses it. `users` reads `ChatIndex.users()`; the live run test
  reads the index's `last()` (a signal of the last reply's id) instead of the list.
- (c) `host/needs.ts` `LiveNeeds`: replies holding something pending, updated as replies change; `pendingQueue` reads it.
  Placed in the chat (not `sessions.ts`) so the summary shape stays the sync work's; `SessionInfo.waiting` is unchanged.
- (d) `disclosure.ts`: a signal per row id, so a toggle wakes its row alone.
- (e) `host/session-table.ts` (`sessionOf`, one id table per list): `tool-row` (via `ToolScope.workspace`, one computed per
  conversation), `queue`, `stale-cache`, `wake`, `runs`, `session-link`, `usage`, `nav.shownSession`. Per-reader computed
  selectors still re-run per list change (O(readers) lookups, each cut by equality), not O(readers x sessions) finds.
- Frozen hidden views (principle 8): `agentOf` / `agentsOf` take `shown`; a hidden subagent panel reads no run. The kept
  computed form (not `lib/freeze.ts`) because it must keep `before`'s node identity.

Turn grouping and edges (later the same day):
- `turnsOf` goes on from the change the chat tells (`host/changes.ts`: `chat-state.ts` notes, for each list it publishes, the list it went on
  from and the places it replaced or appended; `transcript.ts` carries it over the held pages). The turns of those replies are made
  again, found from the end, and the others are kept: a chunk reads 4 messages and steps over 2 turns whatever the session holds
  (before: every held message, 42 in the 30- and the 300-turn tests, whose chat holds a window of recent replies; 0.14 ms at 300
  turns in the stage's first numbers). A list without a told change (a restore, a reply that went, an older page) is read as
  before. `sameTurns` compares from the end.
- `foldTurn` takes each published reply apart once (atoms with their keys, plan writes, finished edits are per-reply `WeakMap`s: a
  published reply never changes): a chunk folds 1 reply, not the turn's. The fold's own walk over the turn's replies stays a pointer pass.
- `conversation.tsx`'s `info` and the `.find`s of `workspace.tsx` read `sessionOf`. `ToolRow` has no computeds (its look is a per-call
  `WeakMap`), `AgentsRow` keeps the forest's computed alone (its flat list and statuses are read once per forest).
- A turn's start and end: `ChatIndex.writes(id)` (one flag per reply, set by `working(now)` and the last reply's id) replaces the
  `busy(status) && last === id` read of `agentContext.live`, which woke every agents row of every turn. Ops for a start / an end
  with the tracker off, 30 vs 300 turns: 1,336 / 533 vs 1,389 / 533 before; 692 / 337 vs 701 / 337 after. With the tracker on, a
  start costs more as the session has more prompts until they outnumber its ticks (the rail's height / 6): bounded by the screen.
- Budget tests (`chunk-budget.test.tsx`, "groups the same messages", "a turn's start and end"; `turns.test.ts`) fail on the old code.

Left: `presence.ts` `waitingCount` and `nav.ts` `isUnread` (`unread().includes`, one signal read by every row; stage 7/8); `turnKeys` and the
chat's own `with` copy of the list are still a pointer pass over the held turns per chunk; pending items are not in `SessionInfo` (stage 1/6).
Pending asks in the stored sessions of the test settle as failed (`settleInterrupted`); live asks are covered by
the index tests.

**Stage 4. One shell, data swap. Done (2026-12-12).** One Conversation with a signal id, settle gate, view state
(anchor row + offset, disclosure keys; LRU 256), draft already keyed. Files: `workspace.tsx`, `conversation.tsx`, `settle.ts`,
`position.ts`, `disclosure.ts`, `transcript.ts`, `src/lib/view-state.ts`. Test: `switch.test.tsx` (the first commit of a switch
does not depend on the turn count); upstream item for `List` first commit not needed.

*Stage 4 result (`conversation/switch.test.tsx`, `settle.test.ts`, `lib/view-state.test.ts`).*
- `workspace.tsx` mounts one `<Conversation host id>` under `<If when={session()}>` whose accessor follows the session, so a switch
  builds no chrome (composer, pending dock, queue, top edge, tracker, the header's neighbours). Inside, the transcript is the only
  part made per session: `<Each of={[key]}>` makes the `List`, its scope and its place, and lets them go with the session before.
  Everything else is a computed of `props.host` / `props.id`, so a session's data and the shell's never mix:
  - `transcript.ts` keys its held pages by session (another session's pages are never read, even in the update that changes it);
    the prompt index's read pages, the pending dock's known items and spoken text, the sender's send in flight and failure, the
    turn clock and the flash mark are all per key; a jump or a landing under way checks the key after each wait.
  - Leases follow the id: `useChatLease` is an effect of `props.id`, rows' `useRunLease` / `useOutputLease` take the per-session scope
    (made again with the session, never mutated), so the row of a session before holds none of the next one's (test: leases `a:0 b:1`).
  - Search reveal (`reveal.ts`) asks by (host, id) as before; the effect now runs as the session comes to show and lands only once the
    list made for that session exists (`made`: key plus node). `flash.ts` gained `stop`.
- Settle gate (`settle.ts`, `firstTurns` = 10): the first commit after a switch draws the 10 turns from just above where the reader left
  (or the last 10); after 60 ms with turns in (`railDelay`) the rest comes, and so does filling the viewport from the store. The
  tracker is mounted by the shell and is fed through `freezeWhileHidden(…, settled)`: its ticks are data of the session, swapped
  once, never torn down and rebuilt per switch (this was the part of the first commit that grew with the turn count: up to
  height / 6 ticks). Until then it holds the last session's and ignores the pointer and jumps.
- View state (`lib/view-state.ts`, LRU 256, in memory): `anchor` ({row, offset} | "end") and `opened` (disclosure by row id) per
  (machine, session). `position.ts` keeps keys, not indexes (the rows held change as the gate opens), measures the anchor after a
  scroll rests and at once as the list goes, and goes to an anchor whose row was not held when the list was made once it is
  (test: scroll up in a 300-turn session, switch, come back: the same prompt is on screen). `disclosure.ts` keeps its signals per
  view as reads of that data.

Measured, headless macOS 1100x900, the clock paused for the first commit (ops / mount items; the first commit is up to the reader's
text showing, settled is 500 ms later):

| | before 30 | after 30 | before 300 | after 300 |
|---|---|---|---|---|
| cold switch (first session shown), first commit | 1,818 / 1,433 | 1,825 / 1,441 | 1,818 / 1,433 | 1,825 / 1,441 |
| warm switch (another session, shell built), first commit | 3,747 / 1,557 | **691 / 611** | 8,328 / 3,207 | **691 / 611** |
| switching back, first commit | 2,302 / 1,030 | **615 / 601** | 6,976 / 2,842 | **615 / 601** |
| cold, settled | 2,809 / 1,852 | 2,811 / 1,854 | 6,400 / 3,061 | 6,402 / 3,063 |
| warm, settled | 4,356 / 2,218 | 2,268 / 1,350 | 8,937 / 3,868 | 5,268 / 1,350 |
| back, settled | 2,302 / 1,030 | 2,036 / 1,345 | 6,976 / 2,842 | 5,036 / 1,345 |

The first commit of a warm switch or a switch back is the same at 30 and at 300 turns (asserted, within 15% + 50), and about 2,950 /
950 less than before at 30 turns and 7,600 / 2,600 less at 300. The cold switch is the first conversation of the run and still builds the
chrome once (the same as before, as it was always built). The settled mount items are the same at both sizes (1,350); settled ops
at 300 are still higher (5,268 vs 2,268) because the tracker's ticks (up to height / 6, text and state each) are updated once the
gate opens: bounded by the screen, after the first frame.

Hybrid (principle 8): not built, on the numbers. A frozen previous list could save only the settled remainder of a switch back (about
1,350 items) while holding that many mounted items hidden, and every row lease (`useRunLease`, `useOutputLease`) would need a
`shown` on `ToolScope` first, as panels have. A switch back is already as cheap on first commit as any warm one (615 ops / 601 items),
the chat stays warm within `budgetsFor(host).warmChats`, and the place and the open rows are data. Prewarm on intent is the data
half and already exists (`prefetchNeighbours`, the sidebar's hover prefetch).

Left: freezing the previous list if the settled cost matters (needs `shown` in `ToolScope`); the composer's editor
state (undo, caret) is one editor across sessions, only its text is per session (fixed after, below); the tracker's ticks cost at
settle is unchanged. The phone session page and the desktop dock use this one shell (`workspace.tsx`); docked subagent panels keep their own
scope and `shown` leases (stage 5/6).

*Follow-up: an anchor older than the pages a chat holds.* A chat read again holds only its recent pages, so a place left further up
used to open at the end. Now the anchor carries `ordinal` (the turn's place in the store, `lib/view-state.ts`), taken from a
snapshot of the held messages made while the session is the one shown (the measure answers after a switch, when the window
already holds the next session's). The conversation computes `owedPlace` (the anchor's ordinal while it lies before the window's
`cursor`), reads back to it with `window.reach(ordinal)` (the call search's jump-to-match uses) and makes the list only once the
pages are in: it opens through `resume` / `initialScrollIndex` on `firstWindow` around the row, so the first commit is the turns
around the place and not the pages between it and the end, and the settle timer waits for it. A read that fails leaves the list
opening at the end as before. `reach` is bound to the session, not to one generation of its transcript: the transcript starts over
when the chat of a returning session comes in (empty to filled), which used to drop the read under way and resolve false; it goes on
from what is held then (the first version of the fix retried on timers and was replaced). Test: `switch.test.tsx` (scroll up a
300-turn session through its pages, switch away and back: the same prompt shows, not the end, within a bounded first commit).

*Follow-up: the composer's editor and dictation per session.*
- Editor state is per session. nsh's editor takes its state (document, history, selection) when it is made; it has no way to
  export a history or put one back (`setContent` is itself an undoable step, which is how session B's undo reached session A's
  text). So `composer/editor.tsx` `createField` makes each session's editor as the session comes to show (an `Each` of the
  session's key, as the transcript) and lets it go with it: its history starts empty, so no undo reaches another session's
  text. The caret and selection are data, `SessionView.editor` (`lib/view-state.ts`, `{text, anchor, head}`), written on each
  transaction and restored when the same draft comes back (a draft that changed meanwhile, sent or recalled, opens at its end).
  What does not come back is the undo history itself: it ends with the session's editor, as it does in a messenger. Held editors
  per session would keep it, at an editor, its plugins and listeners per kept session, which the 256-entry view cap is not
  meant to pay; the cost of re-keying is one editor made per switch (the composer is one `RichEditor`, the shell stays).
  The keys bound to history (Up/Down) are re-bound to the new editor; a focus the old editor held is let go with it
  (`onBlur`), and the new one takes it where the platform's rule says (`takeFocusOnShow`). The terminal's field keeps the same
  shape (its caret is the `Input`'s selection).
- Dictation is bound to the session it started in (`composer/dictation.tsx`, `DictationTarget`). When the composer comes to show
  another session, dictation stops there: the recognizer is stopped (not aborted), so its last words arrive and are written to the
  draft they were said for, never to the one now shown, whose mic is at rest. A native messenger does the same: leaving a chat
  puts away the keyboard and the dictation with it, the words stay in that chat's draft, and the other chat is not typed into;
  carrying a live microphone across chats would write a prompt for one session into another's, and silently changes where the user's
  words go. A Send now that was waiting for the last words is dropped (it was for the session left). Tests: `switch.test.tsx`
  (undo and caret; dictation).

**Stage 5. Panels: front-only, data for the rest, global browser LRU.** `dock.tsx` `renderPanel` renders a body only for the group's
front key or the keep-alive set; `panelView` Storage record; terminal `scrollback` set and replay; chat lease tied to mounted
view (`scope.ts` `useChatLease`); remove `parkedSlots`/closed-left-dock; phone shows the active panel. Files: `panels/dock.tsx`,
`phone.tsx`, `kinds.tsx`, `terminal.tsx`, `browser.tsx`, `file.tsx`, `changes.tsx`, `files.tsx`, `subagent.tsx`, `delegated.tsx`,
`plan.tsx`, `launcher.tsx`, `index.ts`, `slot.ts`. Gain: a hidden tab costs 0 (today a hidden terminal costs the same as a visible
one: 40 commits / 4,480 items per 2 s); chat leases and effects drop from "every opened panel" to "front panels"; browser WebKit
views bounded by a count, not conversations x tabs. Cost: re-mount on show is 1.4-2.2k mount items per heavy tab (measured,
the same as today's switch to a heavy tab on first show; measured remount is 1.5-3x a switch). Test: `dock.test.tsx` counts,
state-restore tests for scroll/selection.

*Stage 5 result (implemented; budget tests in `src/panels/dock.test.tsx`, unit tests in `view.test.ts`, `pages.test.ts`).*
- `renderPanel` renders a body only while its key is mounted: each group's front tab (`frontIn` of the shown layout, so
  tabbed too), the conversation's tab always, plus the browser keep-alive set. A tab behind is a slot with nothing in it.
  Stacked: the panels page mounts only the shown panel, and only while the page is out (`edge.out()`); with the page away
  no panel is a view. The chat lease (`useChatLease`) is an effect of the mounted view, so it goes with the view: no change
  to `scope.ts` was needed; a plan behind another tab holds none (test counts leases through `retainChat`).
- `src/panels/view.ts`: `panelView`, an in-memory LRU of 256 entries keyed by `kind` and the panel's layout key (passed
  to a kind as `viewKey`; a preview with none remembers nothing). File: scroll, selections, Source/Preview. Changes: diff
  scroll, selected file, selected lines, collapsed files, whitespace flag, layout, list size. Files: open folders, selected
  row, filter (the open folders list again on mount). Browser: scroll. Terminal: none; the host's 64 KiB tail replays on
  mount as before, and `scrollback={2000}` is set explicitly. Terminal scroll/selection and a snapshot are not possible in
  nsh 0.9.0 (ledger: "Terminal has no screen snapshot").
- `src/panels/pages.ts`: one global list of the browser pages last shown, across all conversations, kept to
  `budgetsFor(host).parkedPages` (3 local, 1 over the wire, by source, never by device). A page in front is always mounted;
  a kept page stays mounted hidden (another conversation's in the area's closed left dock, which is still how the area keeps
  a panel's content across a layout swap, so the dock's `waiting` area stays, now fed by the global list); an evicted page is
  built again at its address with its scroll put back through `evaluate("scrollY")` (best effort, not verifiable headless).
  `visited`, per-conversation parking and unbounded growth are gone.
- Hybrid (the final design): the last `budgetsFor(host).keepTabs` tabs shown in each group (3 local, 1 over the wire; never
  `follows` kinds such as plan, subagent, delegated, a turn's changes, so their chat leases go with the tab) stay mounted but
  frozen: `src/lib/freeze.ts` `freezeWhileHidden(source, visible)` stops a hidden view following its data (file read, changes),
  and the terminal holds its output while hidden and writes it as one chunk on show. A tab beyond them is made again from
  `panelView`. Prewarm on intent (`budgetsFor(host).prewarm`, 1): a pointer resting on a tab (`intentDelay` of `ui/row.tsx`) or
  focus landing on it mounts it hidden and frozen ahead of the press. A Mod-only press reaches no listener (ledger), so
  150 ms after each switch settles the tabs beside the front one are prewarmed too (budget 2 local, 1 over the wire). Keeping
  tabs laid out at opacity 0 instead of `display: none` needs a `DockArea` option (ledger: "DockArea hides a panel slot").
- Measured (headless macOS 1200x760, `dock.preview.tsx`, mount items; test `the last tabs shown in a group stay mounted but
  frozen`):

  | Cost | Before (all mounted) | After Stage 5 (front only) | Hybrid |
  |---|---|---|---|
  | Hidden terminal fed 400 lines/s, 2 s | 4,240 items / 40 commits | under 100 / 0-2 | 0 / 0 |
  | Hidden idle, 2 s | 32 / 1 | 32 / 1 | 11 / 1 |
  | Switch back, changes | 873 | 268-796 | 256 |
  | Switch back, file | 257 | 840 | 256 |
  | Switch back, terminal | 874 | 2,452 | 1,998 (kept; nsh redraws the squashed view), 865 prewarmed after eviction |
  | Switch to a tab not seen / evicted | n/a (all mounted at open) | 840-2,452 | terminal 819, changes 524, file 361; evicted terminal 946 |

  The hybrid wins every row except terminal switch-back against the old 874: a hidden nsh Terminal is laid out at a cell, so
  shown again it must reset and replay the host's tail (ledger: "Hidden Terminal collapses"). It still beats Stage 5 and
  costs nothing while fed. File 257 to 840 in Stage 5 was a display toggle against a full mount of the editor (400 lines) and
  its bar; view-state restore adds only a ref call and timers.
- The `waiting` area of the closed left dock stays: it is how a kept page of another conversation keeps its instance (the
  test "a page keeps showing while another conversation is").
- Not verified: scroll restore of the editor and diff, and of a browser page, runs through refs the headless runner does not
  let a test read back; the data path (memory set on scroll, read on mount) and the tree/diff-option restore are tested.

**Stage 6. Views subscribe, not sessions.** Mirror leases move to views (Conversation, docked subagents); `follow(run)`; `needs`
channel; `output(run, tool)` channel only while expanded; a delta window of 10-50 ms on the server. Files: `sync/connect.ts`
(`idleChat`, lease), `serve.ts` (`following` keyed by view), `protocol.ts`, `panels/subagent.tsx`, `scope.ts`. Gain: no background
stream for a hidden view; mirror memory O(shown). Test: `sync.test.ts` follow/unfollow, lease counts.

*Stage 6 result (implemented; `src/sync/views.test.ts`, the byte cap in `src/sync/warm.test.ts`).*
Protocol 4. A lease is a view's, on both ends:
- **Mirror** (`sync/connect.ts`): `retainChat` (the Conversation, plan, changes), `retainRun(session, run)` (a docked subagent
  panel, an expanded agent row) and `retainOutput(session, tool)` (an expanded tool row) are on `Host` (optional; a local host has
  none and `useRunLease` falls back to `retainChat`). A run or output lease holds the chat too (its steps are part of its replies)
  and counts in `leases()`. `src/conversation/scope.ts`: `useChatLease(host, session, shown?)`, `useRunLease`, `useOutputLease`
  are effects of the mounted, shown view, so hidden-but-mounted (frozen, principle 8) holds none and the lease comes back on
  show. `panels/subagent.tsx` takes `useRunLease` with its `shown`. A first lease for a run resumes the chat once (in a
  microtask, so one render's views take it together) with the views it holds: the view catches up in one update, from the turn's
  start. Letting a last lease of a run go calls `views(session, views)` at once, no replay. `idleChat` and parking are unchanged
  (a read without a lease takes no run).
- **Host** (`sync/serve.ts`): `following` is keyed by view (`viewKey("chat" | "run" | "output", session, id)`); `resume(session,
  requestId, views)` sets the views and the stream is begun with them (`began`); `views()` only removes (a view not in the resume
  cannot be added, or its chunks would arrive without their start). `sync/views.ts` `viewFilter` sits between the turn's reader
  and the wire: a chunk of a run nobody follows is dropped (owner by `providerMetadata.koi.parentToolCallId`, then by the part's
  id); a run's `data-subagent` record, the session's own chunks and everything that needs the user always go. **needs**: a
  nested call's start is held, and an approval request for it releases the start with it, so `LiveNeeds` (`pendingOf`) on the
  mirror sees an unfollowed run's approval; its answer and result follow (test: item from r3 with nobody following r3, answered
  from the device). **output**: a `preliminary` tool result (the live tail) goes only while `output(tool)` is held; the final
  result always goes. `message` events (a background run that outlived its turn) and the reply under way in `resume` are sent
  without the steps of unfollowed runs (kept: approvals), and an event that changes nothing a view sees is not sent.
- **Batching**: chunks gather per stream for `streamWindow` = 25 ms (`ServeOptions.batch`, 0 = at once); words of one part,
  a call's input deltas and a live output (latest wins) join into one chunk. Frames still go in order, each accepted before the next.
- **Mirror byte cap**: parked chats are dropped, oldest first, past `warm` chats or past `heldBytes` together
  (`budgetsFor({remote: true}).heldBytes`, 16 MiB; `connect(..., { heldBytes })`), measured once as JSON at park.

Measured (`views.test.ts`, loopback, a device showing one conversation, 10 subagents each saying 4 words a round for 24 rounds
at 25 ms, 0.7 s; "before" = every run followed and no window, which is what the wire did):

| | chunks | frames | bytes | chunks/s | bytes/s |
|---|---|---|---|---|---|
| before (all 10 runs followed, no window) | 792 | 792 | 154,630 | 1,160 | 226,400 |
| after (conversation only) | 72 | 72 | 8,936 | 108 | 13,400 |

-91% chunks, -94% bytes; the 72 are the main agent's three chunks a round. A hidden subagent panel receives 0 chunks; a followed
run receives only its own. (The host already joins deltas of one tick, so the window's gain shows only where words come apart: 8
words 3 ms apart go as 1 chunk instead of 8, a test.) What is left: the wiring of the two row leases in `conversation/`
(`AgentDetail` in `agents-row.tsx` takes `useRunLease(host, session, run)`, `WholeOutput`/the expanded tool detail takes
`useOutputLease`) belongs to the stage 3 follow-ups' files; a collapsed agent row's last-tool line is only as fresh as the
run's record (it reads `usage.toolUses` for the count); a needs feed for sessions nobody follows is not done.

*Stage 6 leftovers (protocol 5; `src/sync/resume.test.ts`, `host/warm.test.ts`, `sync/warm.test.ts`, `sync/views.test.ts`, `host/away.test.ts`, `sync/wire.test.ts`).*

1. **Resume settles in every case.** `resume` waited for the chat to leave busy through the `ends` listener, which fires only
   for a session that still exists, is hydrated and is not being removed, so a removal or an unhydrated chat left the promise
   pending. Each session now has a "turn settled or gone" signal (`settled(id)`, `settle(id)` in `host/sessions.ts`): the
   chat's change callback fires it whenever the chat is not busy, before any row check; `remove`, `archive` and `closeAll`
   fire it too. After the wait `resume` prepares the session again, which refuses a removed one and reloads an unloaded
   one. No timeout. Tests: with a 3,000-round turn whose log closes at once while the chat still reads it, a resume asked
   in that window is refused when the session is removed, and settles when the host closes its agents (the removal one hangs
   on the old code).
2. **Eviction on background.** `Budgets.away` (`lib/budgets.ts`): one chat and 8 MiB on this machine, one chat and 4 MiB over
   the wire. One effect on `lifecycle() === "background"` (`host/away.ts`, holders kept weakly) calls `rest(true)` on every
   host and mirror, `rest(false)` when shown. Host (`sessions.rest`): the warm chats are cut to the away budget (the chat
   last left stays; one a view reads, runs or has background work never goes), and the usual budget applies again when
   shown, a chat that went being read from the store when next opened. Mirror (`connect.rest`): reads that nothing holds are
   parked at once, `viewsOf` answers no views so the host stops sending the steps of runs and live outputs (the leases stay
   with their views and `leases()` still counts them), and the parked chats are cut to the wire's away budget; shown, each
   chat whose views were not told resumes once and catches up from the turn's start. Measured: host 4 warm chats, 50,080 B ->
   1 chat, 12,520 B; mirror 3 parked chats, 37,623 B -> 1, 12,541 B (about 4x less held in both); a run lease receives 0 steps
   while away and all of them in one resume after. Not done here: the panel and page budgets (`keepTabs`, `parkedPages`) are
   UI-side and have no away budget yet.
3. **History pages carry a run's last step, not every step.** With `previews`, `Host.history(session, before, { previews: true })`
   over the wire (`serve.ts` `history`) cuts each finished reply's runs (`host/steps.ts` `previewSteps`) to the run's last tool
   step, the calls that start nested runs and anything waiting on the user; the kept step's metadata says how many went and
   where the reply is stored (`elidedOf`), and the run's record counts the tool uses of the whole run. The whole run is read by
   `Host.steps(session, message, ordinal, run)` (a one-message read of the store, `Remote.steps`) and put in place with
   `completeRun`. The reply a running turn is still writing stays whole. Measured (`wire.test.ts`, 7 turns of 6 runs x 40
   steps): a page is 719,131 B whole and 24,979 B as preview (3%); reading one run's 40 steps is 59,419 B. Opt-in: the
   conversation's transcript passes `previews` and calls `steps` through `useRunLease`'s run (an agent row opening, a docked
   panel) and swaps the result in with `completeRun`. Wired (`conversation/transcript.ts` `fill`, `ToolScope.openRun`, `run-reader.ts`):
   history reads pass `previews`; an agent row's press (a panel on the desktops, the row in place in a terminal) reads the run once and
   the panel opens on the whole reply; a panel the dock restored reads through the same reader (`panels/subagent.tsx`). The reader
   shares a read in flight, keeps no steps (the reply holds them) and remembers only that a read failed, so one failed open reads
   once and opening again reads again. Test: `conversation/run-preview.test.tsx` (counts the reads: 0, then 1 at the open, 1 at a
   second open; a failing host: 1, then 2).

**Stage 7. Sidebar and list rows. Done (2026-12-11).** Row = f(`summary(id)`) only; target <= 30 mount items per cell (now ~95) and a title change
at <= 4 ops (now 34); keyed summaries replace `sessions().find` for rows. Files: `sidebar/rows.tsx`, `sidebar/model.ts`,
`lines.ts`, `sidebar/state-mark.tsx`, `host/sessions.ts`. Gain: 59 cells at open from 5,644 to ~1,800 mount items (extrapolated
from the target constant); constant in 5,000 sessions (the list is virtualized already). Test: `scale.test.tsx` budgets.

*Stage 7 result (`sidebar/rows.tsx`, `lines.ts`, `state-mark.tsx`, `draft-row.tsx`, `hint.ts`, `ui/row.tsx`, `ui/actions.tsx`; budgets in
`sidebar/row-budget.test.tsx`, measured headless on `scale.preview.tsx`, Linux 1200x800).*

| | before | after | target |
|---|---|---|---|
| Mount items of one session cell (marginal, one workspace shown whole) | 95 | **35** | 30 |
| Mount items of a working row's mark (marginal) | 21 | **8** | |
| Mount items at open, 59 cells (20 workspaces; the shell's ~800 included) | 5,633 | **2,329** | ~1,800 |
| ...at 5,000 sessions | 5,633 | **2,329** (equal) | constant |
| Ops, one title changes | 34 | **2** | 4 |
| Ops, one session fails (its mark appears) | 62 | **10** | |
| Clock readers (time labels), all 500 sessions shown, 52 session cells mounted | 159 | **53** | one a cell |
| Ops, scrolling the 500-session list top to bottom | 23,265 | **5,159** | |

- **What cost the 95.** A mount item is a view (3), a text (4), an icon (5), a button (6) or an event handler / test id (1 each); the
  headless runner counts them, so `app.workCounts()` ranks any change. Per session cell: `Actions` (a context menu and a sheet in
  every cell) 30; the harness mark's tile and icon 10; the nested meta view and the age's own tooltip view ~12; the label's wrapper
  view 3; the Archive chip and its tooltip (drawn for every row while a pointer hovers) ~10; the rest is the row. What is left is the
  floor of the row as designed: outer view, press button, mark tile and icon, title, age (31) and the handlers and states on them (4).
  Closing the last 5 means giving up the look or the keyboard semantics (a `View` for the `Button`, the mark's tile) and is not worth it.
- **A line is a place, a row reads by id.** `Line` for a session is `{ host, id }`; `SessionLine` takes one computed, `sessionOf(host, id)`
  (`host/session-table.ts`), which wakes the parts only when that session's object changed, and a `state` computed from it. A title
  change leaves `lines()` and the list's keys untouched and rewrites one text. `linesOf` still reads the list to order and group it
  (JS only, no ops); the order depends on `updated`, so it cannot be keyed away.
- **One clock reader per row.** `<If when={ago(t)}>` reads its `when` twice (two readers); the age is one text binding now, hidden
  with times off (`showsTimes`, which reads no clock), so `readers = session cells`. This was the failing `scale.test.tsx` case
  (159 readers against 116): a row held three (`overlay={!!ago()}`, the `If`'s two reads). The scheduler's single timeout is unchanged.
- **Drawn when it can be used.** The Archive and Discard chips and the row's tooltip exist only for the hovered or focused row (`hot`:
  the list's `pointed` cell, one signal; the cell, not the line, so a scroll under a resting pointer keeps it). A finger has no
  chip (as before) and no tooltip. The workspaces' and machines' chips stay drawn: a pointer finds them by label and several
  suites press them, and they are one in eight lines.
- **One menu for the list.** `ListActions` is a single `Actions` around the `List`; each row reports itself as the one the user is
  on (`onNear`: pointer enters, focus in, a touch or press capture), and the menu is for that cell's current line (session,
  workspace, draft, a machine but this one). nsh's `ContextMenu` places the popup at the pointer and opens on a held finger or
  Shift+F10 for any descendant, so nothing is lost. Costs: a right click is preceded by the pointer's move (always true for a
  device; the headless `rightClick` does not move, so tests `hover` the row first), and the menu is not disabled by its groups
  (a disabled menu would not take the hold that a first touch starts); it decides when asked.
- **Unread is a set.** `nav.ts` `unread` is a `ReadonlySet` (`isUnread` a lookup); `presence.ts` `waitingCount` is one pass with no
  list built (`app/waiting.test.ts`). A change to `unread` wakes the visible cells' `state` (about 60 computeds, no ops when their
  value is unchanged), not the list.
- **The digest.** Shown in the row's tooltip (`sidebar/hint.ts`): the title (a line cuts it), the state, the last reply (else prompt),
  the full time. Not a second line: the sidebar is a one-line list scanned by title and age (a second line doubles the rows'
  height), and the guides give a finger no tooltips. It costs a view only while the row is hovered. Not verified on screen: the
  headless Linux target did not draw any tooltip under a synthetic hover (the heading's path tooltip included), so only the text is
  tested (`hint.test.ts`).
- **Look.** Screenshots before and after (`/var/tmp/koi-shot/sidebar-rows-{before,after}-{list-rest,list-hover,list-heading,scale-rest,scale-hover}.png`)
  match: three pixels differ at a state mark's edge (the age sits 6 from the mark through `-ms-0.5` where a wrapper had a `gap-1.5`).
- **The spinner.** A working row's `Spinner` was a `View` bound to `createMotion({ enter: "spin" })` (a motion's opacity and
  transform channels, ten animated bindings) around the icon: 21 mount items, 10 ops. It is one `Icon` with the `animate-spin`
  class now (the same turn a second, linear, run natively; `motion-reduce:animate-none` stands it still as a motion's landing did):
  **8 mount items** (`row-budget.test.tsx`, the "Work" button of `scale.preview.tsx`), for every spinner in the app. nsh has no
  ActivityIndicator in 0.9.0 (its only spinner is the pull-to-refresh state), and one animated rotation on the icon is what the class is.
- **Still open.** The idle cell is 35 against 30. Its floor was argued as 31 (outer view, press button, mark tile and icon, title, age)
  plus four handlers and states; no part left costs less without the tile (the look) or the `Button` (the keyboard semantics), and
  nothing was cut by guessing without a count.

**Stage 8. Navigation as data. Done (2026-12-11).** Phone: the sessions list is the stack's root page (`home`) and the session
is one constant `{name: "session"}` route pushed on it (`nav.ts`); choosing a session is `shown.set(id)` plus one push
(`showSession`), switching on the session page pushes nothing; `settings` is one route kind with the section as data
(`{name: "settings", section}`); the stack follows the room (`stacked()`) with one effect that adds or drops the `session`
page at the line, at once. The sessions drawer (`sessions-drawer.tsx`, its pan and its two blur layers) is gone: the swipe is
the platform's (UIKit's interactive pop, Android's predictive back) and `sessions-reveal.tsx` is Koi's effect on it. The
sidebar is one view in the root page whatever the room (`SidebarSide`: a frame as wide as the sidebar beside the session, or
the page whole stacked; no `<If>`), so turning a phone and resizing never build it again; nothing is mounted per open.
Files: `app/nav.ts`, `shell.tsx`, `sessions-reveal.tsx`, `ui/sidebar-layout.ts`, `panels/phone.tsx`, `settings/settings.tsx`.
Tests: `nav.test.tsx` (route constancy, one push, Back to the mounted list, costs across rotation and the line),
`shell.test.tsx`, `axes.test.tsx`, `dock.test.tsx` rewritten where they described the drawer.

**Stage 8 revised (2026-12-12): the drawer is back, as a focus pull.** On the phone (Galaxy S25) the platform's pop was the
wrong model for the reference (ChatGPT's Android sidebar): predictive back damps the page to well under the finger, the
system header sat outside the blur, the list under the pop was clipped and shifted by the stack's parallax, and nsh gives a
stack's transition no progress (`nsh-upstream.md`, "No transition progress on a NavStack", #5720). So the sessions are a drawer
again (`sessions-drawer.tsx`, on `ui/edge-page.ts`, which returns): the conversation stays in place and only it is blurred
(a sweep from the leading edge that is even and whole at the end, under an even blur that is in early) and tinted, and the
sessions fade in over it at the window's width, sliding in from 48 points off to the left; one animated value, the finger's
1:1 on the UI thread over a distance of 168 points (not a share of the window, so a resize re-derives nothing bound to it),
a release on the structural spring with the flick's velocity. What d3967d2 gave that does not depend on the drawer is kept: the one constant `session` route (the conversation's page is the same in every room, so crossing the line
builds no conversation again, and `shown.set(id)` pushes nothing), `settings` as one route kind with the section as data
(`settingsList` and `withoutSettings`), `atHome` and `atShell` for the gestures and commands that belong to a page, and the
panels page as a route. What went with the list-as-a-page: `home`, `showSession(s)`, `toggleSessions`, the effect that added
and dropped the list's page, `quick` (a key's change now lands at once through `drawerKeyed`), and the sidebar in the page. The sidebar is
still one view across the line: it lives outside the stack, in the row `SessionsDrawer` lays out, as the drawer's layer
(stacked, `absolute`, bound to the edge page) or the frame beside the stack (side by side, with its resize handle and
the window's top and left insets), one wrapper whose class and style follow `stacked()`, so crossing the line builds no
sidebar (a built view cannot move between parents; two mounts cost 336 ops and 230 items at 390x844, the sidebar 268 and 169).
Settings' pages, where they are pages, go over the whole window, so the docked frame is none while one is on top.
What is native and what is not:

| | iOS | Android |
|---|---|---|
| Push / pop, header, back swipe | UINavigationController, interactive pop, system | StackBox slide, predictive back following the finger, system |
| Koi's blur and tint on the page | **not bound to the finger**: UIKit reports the pop after it ends (no progress API); plays for the app's own pops (sessions button, Mod+B) | **not bound to the finger**: an app listening to `BackHandler` progress stops the stack's own preview, so Koi keeps the native one and the effect plays on the release's pop, over the 300 ms slide |
| Keystrokes (Mod+B, Escape) | page `animation: "none"` (instant) | same |

The effect is one `AnimatedValue` (0 session on top, 1 list on top) sprung on the UI thread from the commit of the pop, so it
costs no JS per frame; it cannot follow the finger until NSH exposes the transition's progress (`nsh-upstream.md`, "No
transition progress on a NavStack"). Stage 8 left three items open; they are closed below.

*Stage 8 result, part two (2026-12-12).*
- **Panels are a route.** Stacked, the panels page is one more constant route, `{name: "panels"}`, pushed on the session
  (`nav.ts` `showPanels` / `hidePanels`, `panelsUp`). The system's back, UIKit's interactive pop and Android's predictive back
  take it away natively; `edge-page.ts` (the overlay, its pan, its `BackHandler` progress, the dim and the blur) is deleted.
  The panels are data as before: which are open, which shows (`createPhonePage`, per conversation) live in the dock, and the
  route's page (`PanelsPage`, `panels/phone.tsx`) builds only the panel shown, from `dockControls().page.phone`. The system's
  header carries the title (the menu of the open panels) and New panel; the desktops' own `Header` carries Back too. The
  right-edge swipe stays, as a decision at its release (`PhoneConversation`: a hand's drag past half the width, or a flick,
  pushes the route; with no panel it puts the launcher there first), since a native push cannot follow the finger. Closing
  the last panel pops first and removes it once the slide settles (`closing` keeps it out of what the toggle offers
  meanwhile). `showSessions` pops the session and the panels over it together. Cost, 432x900: opening the page 477 mount items
  / 614 ops the first time, 347 / 511 after; closing it 119-128 items / 106 ops, the same each time (the page's teardown lands
  inside the close, 244 once when measured before the wait was long enough). A browser page kept mounted hidden
  (`pages.ts`) is no longer held by the phone page: popping it takes the page's views with it and the next show builds it
  again at its address (the area's closed left dock still keeps the pages of other conversations).
- **The Workspace is not rebuilt at the line.** Two layers rebuilt it. In the dock, stacked and wide were two branches that each
  built `conversation()`; now the `DockArea` is the same view in both and stacked only changes its layout (one group holding
  the conversation, its rail not drawn, locked), so the conversation is a data swap there, as the medium window's one group
  is. In the stack, the workspace lived in the root page wide and in the session's page stacked; a built view cannot be put
  in another page (measured: a view moves between two `If`s of one tree with no ops, but vanishes moved between two NavStack
  pages). So the page that holds the conversation is now the same in both rooms: the stack is `[session]` side by side and
  `[home, session]` stacked, and crossing the line only adds or drops the list's page under the session (`setRoutes` keeps
  the session's page by value). The sidebar, a virtualized list, is the part built where the room puts it (the session page
  beside the conversation wide, the home page whole stacked). Evidence (`nsh test --trace`): across a crossing the
  transcript's and the composer's view ids ("What should we work on?", the prompt's placeholder) are the same views before
  and after, while the sidebar's, the header's and the composer's room-dependent chips are new. Cost of a crossing in the
  nav preview (two sessions, no transcript): about 1,000 items going wide (the sidebar, the workspace's chrome, the chips),
  729 going narrow; in the dock preview 913-917 wide (was 1,203-1,403) and 413-424 narrow (was 668-670). The draft survives.
  What is left is chrome the room decides (a docked sidebar, the rail), not the conversation.
- **A plain resize is layout only.** Traced: a resize inside a room sends 7-9 ops (frames and overflows, one text measure
  each, and the text input's caret view deleted and made anew: `nsh-upstream.md`, "A text input's caret view is deleted and
  made anew on every relayout"). The 35-115 "mount items" are `Frame` and `Overflow` updates of the views laid out again
  (89 wide width, 55 wide height, 115 / 60 on a stacked session, 35 on the list), not views created. Nothing in Koi remounts
  on a plain resize, so no change was needed; the budgets assert it.
- **Dead code.** `edge-page.ts`, the panels page's overlay, dim, blur and `visible` logic, `phone.tsx`'s `ready` bookkeeping
  and `oneSideAtATime`'s effect that took the panels away as the list came are gone; `sidebar-layout.ts` had no
  `drawerPanel` / `panelKept` left, and its `drawer` / `closeDrawer` aliases of `stacked()` / `showSession()` are gone
  (`sidebar/*` reads those two). `feedback.drawerThreshold` is removed: the panels swipe decides on its release and the
  stack animates the push (a push cannot follow the finger), so no threshold is crossed under the finger to mark. The
  sweep also removed the exports nothing read (`barRow`, `draftsLoaded`, `healthsSchema`, `kindNameOf`, `MachineSection`,
  `sameSessions`, `statusesOf`, `turnLabel` and the wake label chain under it, `wakeRailLabel`, `lastOf`, `icon.drawer`,
  `icon.panelBottom`).
- **Tests.** `nav.test.tsx`: plain resizes (ops and frames per room), the crossing (cost per cycle, the draft and one prompt
  kept). `dock.test.tsx`: the panels page's open and close costs, the crossing in the dock, and the phone tests rewritten for
  the route (the system's back closes it; the leading swipe opens it; a mouse's drag still does nothing).

**Stage 9. Rust: search and write-time summaries.** `koi-store` `search(query, scope, limit)` as a `Later` (FTS5 or scan),
summary columns written on `save`. Files: `ext/koi-store/src/database.rs`, `schema.sql`, `src/host/session-store.ts`,
`src/app/command-palette.tsx` (global search). Gain: 50 MB search in ~3 ms vs 89-551 ms; the list never parses JSON. Test:
store tests + a 50 MB search timing.

*Stage 9 result (implemented; `ext/koi-store/src/search.rs`, `index.rs`, store tests in `database.rs`, `src/host/search.test.ts`).*
- **Search.** `SessionStore.search(scope, query, limit, cursor?, relevance?)` is a `Later`, so it runs on tokio's blocking pool
  (the same `run` every store call uses). `save` writes the text of each message part (text, reasoning, a tool call's input, output
  and error, a subagent's description and result) to `message_text (scope, session, ordinal, part, role, kind, text)`, the
  tool's **whole** output, not its preview. A search streams those rows once: every whitespace-separated word of the query
  must occur in the same part (any case; ASCII words by `memmem` on a lowercased copy, others by char folding). It keeps the best
  `limit` as it goes, then reads the text of those alone for a snippet. A hit is `{ session, ordinal, part, role, kind,
  snippet, ranges }` (kind is the part type, `text`, `reasoning`, `tool-bash`...; `ranges` are UTF-16 offsets into `snippet`,
  so a view can slice). Order is newest session first (keyset cursor) or by relevance (offset cursor; a heuristic: what the
  user wrote above a reply above reasoning above tool output, earlier matches above later). Archived sessions stay searchable
  (their `message_text` is kept).
- **FTS5 or scan.** The bundled SQLite has FTS5. Measured on 49 MB of tool output (500 messages of 100 KB, `--release`, in-memory
  database, `cargo test --release search_timing -- --ignored`): the scan answers in **6-7 ms whatever the query** (a word that
  is absent, one that is rare, one in half the rows; the pages are read once, lowercased, searched; a first version using
  `memchr` on the rarest byte took 5 ms for an absent word and 18-24 ms where the rare byte was common in the text). FTS5 with
  the trigram tokenizer answers in 0.02-0.2 ms, but its index is **52 MB** for the 49 MB (1.06x), takes 0.7-0.9 s to build,
  needs a query of 3 characters or more, and every streaming checkpoint (a reply is saved whole each 5 s) would reindex the
  message. The scan was chosen: flat, no second copy of the text, any query length. The 3 ms target is the floor of reading
  the pages (5 ms measured with nothing to lowercase); 6-7 ms is the measured cost.
- **JS before.** There was no transcript scan in JS to drop: the sidebar matched session **titles** and the palette sessions'
  titles. The 89-551 ms of 1.4 is the cost a JS search would have had over 50 MB; transcript search is new in both places, backed
  by the store from the start. The bridge is one `Later` (16-21 us) and at most `limit` hits returned.
- **Wired.** `Host.search` (this machine's store), over sync a `search` call with a `hello.search` capability flag (a host without
  storage does not offer it). The palette (`app/transcript-search.ts`, entries in a "Transcripts" group with the matched words
  emphasized) and the sidebar's search (`sidebar/model.ts` `matches`: a session lists when its title or its transcript matches)
  ask every machine once the typing has rested 120 ms and the query is 2 or more characters; a newer query drops an older answer.
- **Summaries on `save`.** `sessions` has `message_count, prompt_count, last_prompt, last_reply, last_activity, pending`,
  written in the same transaction (`messages.pending` counts approvals requested and questions pending per message, with a
  partial index). `list` returns them as `StoredSession.digest`, `save` answers them, `SessionInfo.digest` carries them (the
  host updates its row from each save's answer, with no new write), and `SessionSummary` carries them over the wire with the two
  lines clipped to 80 characters (`summaryOf`). A list or sidebar row can read a session's length, its last prompt and reply and
  its pending asks without parsing a transcript; no row uses them yet (Stage 7).
- Cost of the write side: 49 MB of 100 KB tool messages saved with analysis, previews and text rows in 140-170 ms (0.3 ms a message).

**Stage 10. Upstream-dependent.** Memory-pressure event, hidden-subtree suspension, WebView park, Terminal snapshot, List
cell reuse across keys (see ledger). Each unlocks removing a Koi workaround.

## 9. Open questions and unverified claims

- Native per-view cost on iOS, Android, GTK, AppKit is not measured; only the core's 0.2 ms/view macOS comment is available.
  Stage 0 needs an on-device trace (`nsh run --trace`) before the targets in stages 5 and 7 are promised in milliseconds.
- The fixed ~4,000 ops of a conversation is attributed to its chrome from count-independence; it has not been split.
- The cause of 50-60 ops per agent per chunk is not pinned (the `agentsOf` computed re-runs per chunk, nodes keep identity via
  `same()`, so the leak is another binding of the row).
- Runtime counts of signals/computeds/effects were not measured; static counts only (upstream ask for a counter).
- Delegated remote runs, attachments, queued prompt weight, and a long real streaming session on a device were not measured.
- Whether `display:none` suspends native rendering of a `Terminal`, and the WebView creation cost, were not measured.
- Whether a closed `Dialog`/`Sheet` keeps its content mounted is undocumented.
- Android layout animation internals and macOS/Windows navigation code were not read.
