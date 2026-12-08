# Harness tools and user input

T3 Code source reviewed at commit [15a3ce8d](https://github.com/pingdotgg/t3code/tree/15a3ce8d56336fe98a388f7582830cbb60511b99). The catalog at the end links each tool to its exact description, input schema, and visibility annotations.

## Questions, approvals, and tool results

| Runtime | Koi today | Native contract and T3 Code handling |
| --- | --- | --- |
| Codex | Command and file approvals use Koi's approval controls. A native question request gets a reply asking Codex to ask in chat. | `item/tool/requestUserInput` carries a batch of questions and choice labels. The client returns answer arrays keyed by the native question IDs. T3 tracks this pending request separately from approvals, waits for input, and translates its answer values back to those IDs. |
| Claude Code | Tool permissions use `canUseTool`. `AskUserQuestion` now returns a request to ask in chat instead of presenting an Allow/Deny control for a question. | The SDK supplies questions, options, and multi-select flags through `canUseTool`. T3 captures the answers and returns `behavior: "allow"` with `updatedInput` carrying the original questions and answer map. |
| ACP v1 and v2 | Koi negotiates both versions and handles `session/request_permission`. It selects the agent's one-time allow or deny ID, or cancels if that option is unavailable. | Permission options are agent-provided IDs. Agents that expose form elicitation can provide a JSON schema and receive typed form content. T3 also adapts agent-specific question requests and can surface URL elicitation on supported connections. Availability depends on the agent and negotiated capability. |
| Koi host tool | Codex can call the read-only `koi_workspace_info` in threads where it was registered. It returns a typed result and uses the existing tool approval path when a tool requires approval. | A richer app-owned tool can pause for input in Koi and then submit its result through its own adapter bridge. Provider-native questions should keep their native reply channel. |

Sources: [Codex handling in T3](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts#L7100), [Claude handling in T3](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts#L14165), [ACP form handling in T3](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/provider-acp/src/server/adapter.ts#L9432), [Claude Agent SDK user input](https://code.claude.com/docs/en/agent-sdk/user-input).

A future Koi question card can reuse the conversation's interaction surface and carry a request ID, per-field IDs, labels, help, choices, multiplicity, custom-answer rules, and response validation. Keep the pending RPC on the owning machine and sync a serializable request to paired clients. Resolve on the first accepted submission, then settle on cancel, turn end, or adapter disconnect. Codex answer arrays, Claude's updated input, and ACP form content can stay in the respective adapters. Free text, one choice, multiple choices, and explicit cancellation cover the initial UI. ACP can add typed fields as the negotiated request requires them.

Native permission modes determine when built-in tools pause. Once a request arrives, Koi carries its supported actions and explanation in the AI SDK approval chunk. The host checks the requested action again before forwarding the native decision. Session approval appears only when the adapter or the native request supports it. Host-executed tools continue to use the approval policy in their tool definition. [AI SDK tool approvals](https://ai-sdk.dev/docs/ai-sdk-harnesses/tools#tool-approvals)

## Native controls and T3 injection

| Surface | Koi change | T3 Code behavior |
| --- | --- | --- |
| Codex account integrations | Settings can opt into native `apps`, `browser_use`, and `image_generation`, which are off by default. A running conversation applies the new configuration on its next turn. Explicit MCP configuration and coding tools remain available. | For interactive tools, registers MCP via thread `config` with scoped auth. `t3-code` excludes `delegate_task` and `t3_thread_wait`. `t3-code-direct` exposes those two outside Code Mode and deferred discovery. Custom MCP entries stay separate. Disabled skills use native `skills.config` rules. |
| Codex short text-generation helper | Koi's change applies to its App Server sessions. | T3's separate helper passes trailing overrides for `features.apps=false`, `features.connectors=false`, and `features.plugins=false`. It enumerates configured MCP servers and disables named entries because Codex merges the MCP table. That policy belongs to the helper, while interactive sessions have their own tool catalog. |
| Claude account integrations | App connectors and Artifacts are off by default. Enabling either removes Koi's corresponding `disableClaudeAiConnectors` or `enableArtifact: false` restriction and defers to Claude's account and configuration. Claude Code applies the change when Koi resumes the session for its next turn. | Interactive T3 uses SDK `mcpServers`, `allowedTools`, optional `disallowedTools`, and `skillOverrides`. Its T3 MCP allow rule narrows in read-only mode. In a capability probe, it sets `ENABLE_CLAUDEAI_MCP_SERVERS=false`, uses empty MCP configuration with strict mode where supported, and skips hooks. `ENABLE_TOOL_SEARCH` controls discovery and is distinct from disabling a server. |
| ACP | Existing OpenCode and generic ACP behavior is preserved. Koi reads the agent's advertised controls and uses their IDs. | MCP is passed using the available provider path, including HTTP, a stdio bridge, or negotiated MCP-over-ACP. Provider and thread configuration determine the server and skill set. |
| OpenCode direct adapters | Koi runs OpenCode through ACP. | T3's direct OpenCode adapters install native permission rules. Disabled skills get explicit deny rules after grants. The v2 adapter also applies rules for MCP servers a session still knows about after they are removed from settings. |
| Pi short-lived helpers | Koi has no Pi adapter. | T3 can append `--no-tools` and `--no-extensions` after user launcher arguments when running an isolated helper. Interactive Pi can load an extension that exposes T3 MCP tools. |
| API endpoint | Codex uses native `openai_base_url` for the built-in OpenAI provider. Claude uses native `ANTHROPIC_BASE_URL`. A blank field delegates to machine configuration. Codex retains service tier. | Provider instances support separate launcher settings and environment overrides. Options are provider-specific. |

Sources: [Codex interactive configuration](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts#L1735), [Codex text-generation flags](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/textGeneration/CodexTextGeneration.ts#L44), [Claude interactive MCP](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts#L3034), [Claude probe](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/provider/ClaudeProvider.ts#L274), [ACP integration](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/provider-acp/src/server/adapter.ts), [Codex config reference](https://learn.chatgpt.com/docs/config-file/config-reference), [Claude configuration reference](https://code.claude.com/docs/en/settings-reference#disableclaudeaiconnectors).

Additional adapters: [OpenCode permission rules](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/provider-opencode/src/server/v2/adapter.ts#L504) · [Pi launch flags](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/provider-pi/src/server/mcpInjection.ts#L271).

## Koi adapter boundaries

Native Codex App Server, Claude Agent SDK, and ACP emit different request and stream formats. Koi normalizes these at the adapter boundary, then uses the AI SDK's `UIMessageChunk` shape for local streaming and paired-device sync. Both reconstruct the same typed `UIMessage` shape used by NSH views and persisted message pages. Sync adds only an envelope for sequencing, replay, and request routing. SQLite stores the message as JSON with separate indexes for the fields used in paged reads and usage queries. Binary files can stay behind host-scoped references. [AI SDK harness architecture](https://github.com/vercel/ai/blob/main/architecture/harness-abstraction.md)

The current ACP adapter is the extension point for arbitrary agents. A direct adapter can expose capabilities earlier and with fewer translations when an individual CLI offers more. An opt-in Codex or Claude ACP route would need parity tests for native session resumption, steering, tool registration and results, approval and question handling, and usage reporting before replacing a direct route. The upstream Codex ACP adapter exposes steering as an extension, and Claude ACP's v2 route is described as a preview. A direct OpenCode comparison can use the same parity tests against Koi's existing ACP path. [Codex ACP](https://github.com/agentclientprotocol/codex-acp/blob/main/readme-dev.md#v2-support) · [Claude ACP](https://github.com/agentclientprotocol/claude-agent-acp) · [AI SDK harness adapters](https://ai-sdk.dev/docs/ai-sdk-harnesses/harness-adapters)

## Workspace identity across machines

T3 links environments separately from projects. For remote delegation it resolves the source project's Git identity, requests paged project summaries on the linked environment, and searches for an exact canonical repository key. A unique match selects the destination checkout. Zero or multiple matches require an explicit destination project. Its resolver normalizes clone URLs, strips credentials, ignores filesystem remotes, and prefers a configured PR remote, then upstream, then origin. Handoff uses the same identity resolution and has its own approval and checkout steps. [Repository resolver](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/project/RepositoryIdentityResolver.ts) · [Remote delegation](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/peer/RemoteDelegation.ts#L185) · [Thread handoff](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/peer/handoff/ThreadHandoff.ts#L206)

Koi currently stores workspace paths on their owning host. A compatible starting point is a workspace reference scoped to the paired machine plus an optional cached repository identity. Resolve the identity off the UI thread with local Git configuration, omit credentials and Git-local URLs from sync, and treat a canonical match as a suggestion. An explicit link can join non-Git folders, mirrors, forks, or multiple worktrees. A branch name and commit are checkout information and can vary within that link. Any later action would still target a particular authorized machine and workspace. The link would neither copy files nor grant access. This is a design for future linking, with cross-machine subagents out of scope.

## How the custom tools are presented

T3 uses one shared MCP toolkit with session-scoped access and provider-specific presentation. In deferred mode it starts with capability discovery, delegation, task status, and `tool_search`. Some clients use a proxy tool, `tool_call`, with `name` and optional `arguments`. Other tools can be hidden by startup settings, feature flags, session access, or provider capabilities. The catalog below is the set of definitions, independent of which tools a particular turn advertises. [Tool exposure](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/McpToolExposure.ts) · [Proxy schema](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/McpHttpServer.ts#L1739)

| Selected tools | Behavior and parameter details |
| --- | --- |
| `orchestrator_capabilities` | Lists providers, models, available overrides, and runtime modes for an optional destination environment. `search` filters model IDs and labels. |
| `delegate_task` | Starts one child with the supplied `task`. The optional `target` accepts `providerInstanceId`, `driverKind`, `model`, provider-specific `options`, `environmentId`, and `projectId`. `isolation` picks shared checkout or worktree. `mode` chooses async or bounded wait. |
| `task_status`, `task_cancel` | Read or cancel a child by `taskId`. Cancellation optionally records a `reason` and accepts a `clientRequestId` for retries. |
| `t3_thread_list`, `t3_thread_read` | Read bounded thread summaries or a page of messages or activity. Inputs include project or thread ID, environment, cursors or positions, and limits. A read can select an individual item and text offset. |
| `t3_thread_send`, `t3_thread_wait` | Send, queue, steer, or restart a turn. Optional `outputSchema` requests structured data. Wait targets an environment, thread and optional run, with options for time budget, structured output, and delegated work settling. |
| `t3_pending_request` | Lists, reads, or answers pending user questions using `action`, target environment or thread, `requestId`, and an `answers` map. Its read result retains question IDs, option labels, descriptions, previews, multi-select and custom-answer metadata. Permission approvals use their own path. |
| `t3_queue` | Lists, reads, edits, cancels, reorders, or promotes a queued message into steering. Actions use thread and run IDs, replacement text, ordering targets, and pagination as applicable. |
| `request_secret` | Shows a host-managed input card with a label, reason, optional URL, placeholder or named fields. Its delivery mechanism returns a reference or a file. Useful as a reference for separating sensitive fields from ordinary model-visible answers. |
| `t3_submit_output`, `send_to_user`, `html_render` | Deliver structured JSON, visible Markdown, or an inline HTML result through separate presentation paths. |
| `preview_*`, `device_*` | Operate on T3's preview tabs and configured device hosts. Preview actions use tab identifiers, URLs, snapshots and action inputs. Device actions use host, target and session identifiers. |
| Project, issue, PR, CI, scheduling and attachment tools | Work against T3's saved project metadata, issue tracker, source-control integration, queues and uploaded files. The catalog links the exact fields for each tool. |

## Background work and wakes

Background work outlives the turn that started it. Who wakes the parent agent when it ends, and what Koi shows, differs by runtime.

| Runtime | Background work | Who wakes the parent | Koi |
| --- | --- | --- | --- |
| Claude Code | `Agent` calls with `run_in_background`; the CLI reports them as `task_started`, `task_progress` and `task_notification` messages (`claude-subagents.ts`). | The CLI. Main-agent output that arrives with no turn open opens a host turn (`startsReply` in `claude-code.ts`). | Run progress is kept on the run's reply; the autonomous reply is a turn of its own with a `data-wake` marker. |
| Codex | `spawnAgent` children that keep running after the parent's turn; a finished child shows as a `subAgentActivity` item. Codex 0.174 does not start a new parent turn when a child finishes. | Nobody. Koi's opt-in setting "Wake the agent when a background agent finishes" (Codex only, default off; it spends a turn the user did not ask for) has the host start a turn when the session is idle. These turns are host-initiated, serialized, and skipped when the user prompts meanwhile. | A `data-wake` marker with the runs that finished. |
| ACP v2 | The `background` snapshot of `state_update` (terminal, tool_call, subagent), `subagent_update`, and agent-initiated foreground work (`schema/v2/schema.json`, `StateUpdate`, `BackgroundWork`). | The agent: it MUST report `state_update` `running` when foreground work starts, with no prompt request or synthetic user message, and `idle` when it ends. Koi opens a host turn on `running` (or `requires_action`) with no prompt in flight and ends it on `idle` (its `stopReason` maps as in a prompted turn; `error` fails the turn). | A `data-wake` marker with cause "agent". |
| ACP v1 | Nothing standard for the main session. `state_update` and `subagent_update` exist in `schema/v1/schema.json` only for child sessions, and only after the client advertises `subagents`, which Koi does not. | Nobody defined. Koi's own rule: the first agent message, thought or tool call that arrives with no prompt running opens a host turn; it ends after a quiet period (2 s) with no update and no unfinished tool call or approval. The same period after a prompt settles swallows its late chunks. | A `data-wake` marker with cause "agent". |

ACP adapter rules (`acp.ts`):

- Nothing opens a turn before `setup()` returned: `session/load` (v1) and `session/resume` (v2) replay history as `session/update` before their response.
- v2: an `idle` snapshot, a repeated snapshot, `unknown`, or content with no `running` before it opens nothing. The spec requires `running` first, so such content is dropped.
- Updates of other sessions (a v2 child's own `session/update`) are dropped, and `subagent_update` and `background` snapshots are not rendered.
- The host never prompts while an autonomous turn runs. A new user prompt aborts it, and the adapter sends `session/cancel` as for a prompted turn.
- With no host observer, or while another turn runs, autonomous updates are dropped.

The host, not the adapter, marks every autonomous reply with a `data-wake` part as its first part. It is shown as a divider ("Audit finished", "3 agents finished: a, b, c"; "The agent continued on its own" for cause "agent") that opens the subagent panel. Runs that finished are coalesced into one marker. Cause "agent" carries no runs: it is used when the cause is unknown, as for every ACP autonomous turn (`wakeFor` in `src/host/wake.ts`).

## T3 toolkit catalog

Question marks mark fields declared optional directly in the schema. Some schemas derive optionality, defaults or shape from shared types. The definition and input links are authoritative for nested fields, constraints, return types, exact tool descriptions and availability.
### worktree

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `t3_worktree_handoff` | `branch`, `baseRef?`, `startFromOrigin?`, `runSetupScript?`, `continuationPrompt?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/worktree/tools.ts#L28) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/worktreeMcp.ts#L6) |
| `t3_worktree_status` | No tool-specific input declared here | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/worktree/tools.ts#L44) |
| `t3_worktree_list` | `environmentId`, `threadId?`, `query`, `cursor`, `limit`, `refKind`, `includeMatchingRemoteRefs` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/worktree/tools.ts#L63) |

### workflow

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `t3_workflow` | `action`, `workflow?`, `input?`, `idempotencyKey?`, `runId?`, `status?`, `tag?`, `subject?`, `kind?`, `wait?`, `key?`, `channel?`, `value?`, `signalId?`, `reason?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/workflow/tools.ts#L18) |

### toolSearch

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `tool_search` | `query` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/toolSearch/tools.ts#L8) |

### thread

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `t3_thread_organize` | `environmentId`, `threadId?`, `action`, `snoozedUntil?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/thread/tools.ts#L35) |
| `t3_thread_group` | `environmentId`, `threadId?`, `action`, `group?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/thread/tools.ts#L81) |
| `t3_queue` | `action`, `environmentId`, `threadId?`, `queuedRunId?`, `text?`, `beforeRunId?`, `targetRunId?`, `cursor?`, `limit?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/thread/tools.ts#L103) |
| `t3_pending_request` | `action`, `environmentId`, `threadId?`, `requestId?`, `answers?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/thread/tools.ts#L148) |
| `t3_thread_configure` | `environmentId`, `threadId?`, `modelSelection?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/thread/tools.ts#L174) |
| `t3_thread_transfer` | `action`, `environmentId`, `threadId?`, `sourcePoint?`, `targetThreadId?`, `title?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/thread/tools.ts#L187) |
| `t3_thread_search` | `environmentId`, `query`, `limit?`, `projectId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/thread/tools.ts#L214) |
| `run_scheduled_task_now` | `environmentId`, `taskId` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/thread/tools.ts#L242) |
| `t3_submit_output` | `json` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/thread/tools.ts#L264) |

### theme

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `t3_theme_read` | `themeId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/theme/tools.ts#L27) |
| `t3_theme_set` | `themeId?`, `theme?`, `appearance?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/theme/tools.ts#L55) |

### pullRequests

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `link_pull_request` | `environmentId`, `threadId?`, `url?`, `repository?`, `number?`, `host?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L330) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L64) |
| `link_pull_requests` | `environmentId`, `threadId?`, `urls` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L344) |
| `unlink_pull_request` | `environmentId`, `threadId?`, `url?`, `repository?`, `number?`, `host?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L362) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L64) |
| `unlink_pull_requests` | `environmentId`, `threadId?`, `states` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L376) |
| `list_thread_pull_requests` | `environmentId`, `threadId?`, `states?`, `cursor?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L394) |
| `watch_pull_request` | `environmentId`, `threadId?`, `url?`, `repository?`, `number?`, `host?`, `until?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L423) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L413) |
| `unwatch_pull_request` | `environmentId`, `threadId?`, `url?`, `repository?`, `number?`, `host?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L438) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L64) |
| `write_pull_request_guides` | `environmentId`, `pullRequests` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L483) |
| `read_pull_request_guide` | `environmentId`, `url`, `repository`, `number`, `host` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L500) |
| `pull_request_read` | `environmentId`, `number?`, `repository?`, `include?`, `includeResolved?`, `cursor?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L657) |
| `pull_request_list` | `environmentId`, `state?`, `involvement?`, `query?`, `limit?`, `cursor?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L680) |
| `pull_request_create` | `environmentId`, `head?`, `title`, `body`, `base?`, `draft?`, `private?`, `labels?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L706) |
| `pull_request_update` | `environmentId`, `number?`, `repository?`, `title?`, `body?`, `ready?`, `state?`, `addLabels?`, `removeLabels?`, `requestReviewers?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L733) |
| `pull_request_respond` | `environmentId`, `number?`, `repository?`, `reviewThreadId?`, `body?`, `resolved?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L759) |
| `pull_request_review` | `environmentId`, `number?`, `repository?`, `verdict`, `expectedHeadSha?`, `body?`, `comments?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L792) |
| `pull_request_merge` | `environmentId`, `number?`, `repository?`, `expectedHeadSha`, `method?`, `auto?`, `stack?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L813) |
| `ci_logs` | `environmentId`, `number?`, `repository?`, `check?`, `tailLines?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L868) |
| `ci_rerun` | `environmentId`, `number?`, `repository?`, `check?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/pullRequests/tools.ts#L890) |

### project

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `t3_project_list` | `environmentId`, `cursor?`, `limit?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/project/tools.ts#L59) |
| `t3_project_read` | `environmentId`, `projectId` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/project/tools.ts#L74) |
| `t3_project_create` | `environmentId`, `title`, `workspaceRoot`, `createWorkspaceRootIfMissing?`, `defaultModelSelection?`, `scripts?`, `trackedFolders?`, `workspaceRoot?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/project/tools.ts#L84) |
| `t3_project_update` | `environmentId`, `projectId`, `title?`, `workspaceRoot?`, `defaultModelSelection?`, `autoPull?`, `projectIcon?`, `faviconPath?`, `defaultThreadEnvMode?`, `scripts?`, `trackedFolders?`, `pinned?`, `archived?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/project/tools.ts#L96) |
| `t3_project_delete` | `environmentId`, `projectId`, `force?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/project/tools.ts#L105) |
| `t3_project_clone` | `environmentId`, `provider?`, `repository?`, `remoteUrl?`, `destinationPath`, `protocol?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/project/tools.ts#L119) |
| `t3_thread_launch` | `environmentId`, `projectId?`, `scratch?`, `title`, `generateTitle?`, `modelSelection?`, `runtimeMode?`, `interactionMode?`, `workspaceStrategy?`, `message?`, `attachments?`, `outputSchema?`, `clientRequestId?`, `delegatedFrom?`, `workflowRun?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/project/tools.ts#L135) |
| `t3_thread_import` | `group?`, `source`, `projectId`, `title`, `modelSelection`, `runtimeMode?`, `interactionMode?`, `worktreePath?`, `branch?`, `bundle?`, `messages`, `continuationPrompt?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/project/tools.ts#L200) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L701) |

### previewControls

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `t3_preview_list` | `cursor?`, `limit?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/previewControls/tools.ts#L26) |
| `t3_preview_close` | `tabId` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/previewControls/tools.ts#L42) |

### preview

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `preview_status` | See schema | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/preview/tools.ts#L60) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/previewAutomation.ts#L62) |
| `preview_open` | `url?`, `open?`, `show?`, `reuseExistingTab?`, `profileId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/preview/tools.ts#L78) |
| `preview_dialog` | `accept`, `promptText?`, `authChallengeId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/preview/tools.ts#L94) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/previewAutomation.ts#L149) |
| `preview_navigate` | `url?`, `target?`, `readiness?`, `timeoutMs` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/preview/tools.ts#L105) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/previewAutomation.ts#L215) |
| `preview_resize` | `mode`, `preset?`, `width?`, `height?`, `orientation?`, `timeoutMs` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/preview/tools.ts#L116) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/previewAutomation.ts#L234) |
| `preview_set_appearance` | `colorScheme` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/preview/tools.ts#L129) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/previewAutomation.ts#L281) |
| `preview_snapshot` | `includeImage?`, `save?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/preview/tools.ts#L146) |
| `preview_act` | `action`, `locator?`, `selector?`, `x?`, `y?`, `button?`, `clickCount?`, `text?`, `clear?`, `values?`, `source?`, `target?`, `paths?`, `key?`, `modifiers`, `deltaX?`, `deltaY?`, `timeoutMs?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/preview/tools.ts#L169) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/previewAutomation.ts#L451) |
| `preview_evaluate` | `expression`, `awaitPromise?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/preview/tools.ts#L191) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/previewAutomation.ts#L483) |
| `preview_wait_for` | `selector?`, `locator?`, `text?`, `urlIncludes?`, `timeoutMs` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/preview/tools.ts#L202) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/previewAutomation.ts#L492) |
| `preview_recording_start` | See schema | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/preview/tools.ts#L213) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/previewAutomation.ts#L62) |
| `preview_recording_stop` | See schema | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/preview/tools.ts#L227) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/previewAutomation.ts#L62) |

### orchestrator

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `orchestrator_capabilities` | `environmentId`, `search?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L78) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L653) |
| `delegate_task` | `task`, `target?`, `title?`, `role?`, `isolation?`, `mode?`, `timeoutMs?`, `clientRequestId?`, `runtimeMode?`, `interactionMode?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L92) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L174) |
| `task_status` | `taskId` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L106) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L263) |
| `task_cancel` | `taskId`, `reason?`, `clientRequestId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L121) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L268) |
| `t3_workflow_stop` | `environmentId`, `threadId`, `subagentId` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L134) |
| `t3_background_wait` | `taskIds`, `waiting?`, `needsUserAction?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L149) |
| `schedule_task` | `environmentId`, `projectId`, `prompt`, `schedule`, `title?`, `enabled?`, `bindToCurrentThread?`, `freshSession?`, `clientRequestId?`, `scheduledTaskId?`, `prompt?`, `schedule?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L176) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L853) |
| `list_scheduled_tasks` | `environmentId`, `projectId?`, `scheduledTaskId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L189) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L887) |
| `delete_scheduled_task` | `environmentId`, `scheduledTaskId` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L203) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L1078) |
| `request_secret` | `label`, `reason`, `url?`, `placeholder?`, `delivery?`, `fields?`, `value?`, `timeoutMs?`, `clientRequestId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L215) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L942) |
| `create_threads` | `threads`, `clientRequestId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L230) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L290) |
| `t3_thread_list` | `environmentId`, `projectId`, `allProjects?`, `statuses?`, `titleContains?`, `settled?`, `snoozed?`, `includeSubagents?`, `cursor?`, `limit?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L244) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L363) |
| `t3_thread_read` | `environmentId`, `threadId`, `itemId?`, `textOffset?`, `view?`, `afterPosition?`, `beforePosition?`, `limit?`, `runLimit?`, `maxCharsPerItem?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L258) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L450) |
| `t3_thread_update` | `threadId?`, `action`, `title?`, `clientRequestId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L273) |
| `t3_thread_send` | `environmentId`, `threadId`, `message`, `mode?`, `freshContext?`, `outputSchema?`, `clientRequestId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L290) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L560) |
| `t3_thread_wait` | `environmentId`, `threadId`, `runId?`, `timeoutMs?`, `untilDelegatedWorkSettled?`, `untilOutput?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L303) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L592) |
| `t3_thread_interrupt` | `environmentId`, `threadId`, `runId?`, `reason?`, `stop?`, `clientRequestId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L317) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L627) |
| `t3_thread_handoff` | `environmentId?`, `projectId?`, `continuationPrompt?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L329) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L758) |
| `t3_environment_links` | No tool-specific input declared here | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L343) |
| `t3_environment_link` | `environmentId?`, `url?`, `hint?`, `reason?`, `requestedAccess?`, `clientRequestId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L357) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L1009) |
| `t3_environment_unlink` | `environmentId` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L371) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/orchestratorMcp.ts#L1062) |

### message

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `send_to_user` | `message` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/message/tools.ts#L11) |

### issues

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `list_issues` | `projectId?`, `state?`, `query?`, `limit?`, `cursors?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/issues/tools.ts#L244) |
| `read_issue` | `url?`, `key?`, `projectId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/issues/tools.ts#L270) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/issues/tools.ts#L41) |
| `create_issue` | `projectId?`, `scope?`, `title`, `body?`, `labels?`, `assignees?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/issues/tools.ts#L284) |
| `comment_on_issue` | `url?`, `key?`, `projectId?`, `body`, `audience?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/issues/tools.ts#L310) |
| `set_issue_state` | `url?`, `key?`, `projectId?`, `state` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/issues/tools.ts#L333) |
| `link_issue` | `url?`, `key?`, `projectId?`, `threadId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/issues/tools.ts#L351) |
| `unlink_issue` | `url?`, `key?`, `projectId?`, `threadId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/issues/tools.ts#L365) |
| `list_thread_issues` | `threadId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/issues/tools.ts#L378) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/issues/tools.ts#L60) |

### html

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `html_preview` | `path?`, `html?`, `width?`, `appearance?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/html/tools.ts#L30) |
| `html_render` | `path?`, `html?`, `title`, `height` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/html/tools.ts#L79) |

### feedback

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `t3_feedback` | See schema | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/feedback/tools.ts#L25) |

### environment

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `t3_environment_read` | `environmentId` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/environment/tools.ts#L68) |
| `t3_environment_preferences_update` | `environmentId`, `defaultThreadEnvMode`, `newWorktreesStartFromOrigin`, `enableProviderUpdateChecks`, `backgroundActivity?`, `sourceControlWritingStyle` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/environment/tools.ts#L85) |
| `t3_mcp_servers_read` | `environmentId`, `projectId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/environment/tools.ts#L125) |
| `t3_mcp_server_update` | `environmentId`, `projectId?`, `name`, `server` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/environment/tools.ts#L139) |

### device

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `device_list` | `hostId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/device/tools.ts#L30) |
| `device_open` | `deviceId?`, `platform?`, `hostId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/device/tools.ts#L51) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/device.ts#L644) |
| `device_screenshot` | `deviceId?`, `hostId?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/device/tools.ts#L73) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/device.ts#L672) |
| `device_close` | `deviceId?`, `hostId?`, `shutdown?` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/device/tools.ts#L88) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/device.ts#L693) |

### attachment

| Tool | Top-level input fields | Exact description and schema |
| --- | --- | --- |
| `t3_attachment_prepare_upload` | `upload` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/attachment/tools.ts#L34) |
| `t3_attachment_discard` | `attachmentId` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/attachment/tools.ts#L44) · [input type](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/packages/contracts/src/assets.ts#L148) |
| `t3_thread_send_attachments` | `threadId?`, `message?`, `attachments` | [Definition](https://github.com/pingdotgg/t3code/blob/15a3ce8d56336fe98a388f7582830cbb60511b99/apps/server/src/mcp/toolkits/attachment/tools.ts#L50) |
