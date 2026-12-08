// The words between T3 Code's delegation contract and Koi's insides, in one place: each mapping is a table, tested in
// `t3.test.ts`. The tool surface (`contract.ts`) speaks T3; the service, ledger and harnesses speak Koi.
//
// | T3 `runtimeMode`  | Koi access rung    | back                                                          |
// | approval-required | approval-required  | approval-required                                             |
// | auto-accept-edits | auto-accept-edits  | auto-accept-edits                                             |
// | full-access       | full               | full-access                                                   |
// | (auto: not exposed)| -                 | -                                                             |
// | inherit           | the session's own  | -                                                             |
// | (none)            | read-only          | approval-required: the narrowest T3 value, which says more than it is (lossy, one way) |
import { type Access, accessLevels } from "../../harness/access";
import { sessionLink } from "../../lib/session-link";
import { type Agent, agentIds, isAgent } from "../agents";
import { type DriverKind, driverKinds, requestKinds, type runtimeModes } from "./contract";

export type RuntimeMode = (typeof runtimeModes)[number];
export type RequestKind = (typeof requestKinds)[number];

/**
 * T3's driver kind for each Koi harness. T3 names a provider instance by its driver kind unless the user made more
 * (`defaultInstanceIdForDriver`), and Koi has one instance per harness, so the kind is also its `providerInstanceId`.
 * A harness without an entry does not type-check: adding one means choosing its T3 name here.
 * TODO(t3-parity): a generic ACP agent has no T3 driver kind of its own (T3 runs them as `acp-generic`-style instances named by the user); Koi lists each registered ACP harness under its own id until Koi can register user-named ACP agents.
 */
const driverOf = { "claude-code": "claudeAgent", codex: "codex", opencode: "opencode" } as const satisfies Record<Agent, DriverKind>;

/** T3's driver kind for a harness id; a harness this machine does not know (a paired machine's newer one) keeps its own id. */
export const driverKindOf = (agent: string): string => (isAgent(agent) ? driverOf[agent] : agent);

/** The harness of a driver kind; none when no harness has it. */
export const agentOfDriver = (kind: string): Agent | undefined => agentIds.find((agent) => driverOf[agent] === kind);

/** Whether `kind` is one of the driver kinds Koi can run (`driverKinds` and `driverOf` agree). */
export const isDriverKind = (kind: string): kind is DriverKind => driverKinds.some((known) => known === kind);

/** The rung of a T3 `runtimeMode`; none for `inherit`. */
export function accessOfRuntimeMode(mode: RuntimeMode | "inherit"): Access | undefined {
  switch (mode) {
    case "inherit": return undefined;
    case "full-access": return "full";
    default: return mode;
  }
}

/**
 * T3's `runtimeMode` for a rung. Koi's `read-only` has no T3 name: it reads as `approval-required`, the narrowest, so a
 * read-only session still gets a valid value (and a child asked for `approval-required` there is refused as wider).
 */
export function runtimeModeOf(access: Access): RuntimeMode {
  switch (access) {
    case "full": return "full-access";
    case "read-only": return "approval-required";
    default: return access;
  }
}

/** T3's `runtimeModes` for rungs: each mode once, in T3's order. */
export function runtimeModesOf(levels: readonly Access[]): RuntimeMode[] {
  const modes = new Set(accessLevels.filter((level) => level !== "read-only" && levels.includes(level)).map(runtimeModeOf));
  return [...modes];
}

/**
 * T3's `ProviderRequestKind` for a pending approval on `tool` (the child's own name for it: Claude `Bash`, Codex `command`,
 * ACP `edit`, an MCP tool). Koi asks only for tool approvals, so `mcp-elicitation` (a form an MCP server asks) is never used.
 * TODO(t3-parity): kind is read from the tool's name, not from a request kind the harness reports (harnesses report none); reconsider when `approval-requested` parts carry one.
 */
export function requestKindOf(tool: string): RequestKind {
  const name = tool.toLowerCase().replace(/^mcp__[^_]+__/, "");
  if (/^(bash|command|shell|exec|execute|run|terminal|powershell)/.test(name)) return "command";
  if (/^(read|grep|glob|ls|list|search|find|view|fetch|webfetch|websearch)/.test(name)) return "file-read";
  if (/^(write|edit|multiedit|patch|apply|delete|move|rename|create|notebook|filechange|file-change)/.test(name)) return "file-change";
  return "permission";
}

/** The link that opens a child session in Koi (`koi://session`); the same one a notification press opens. */
export const childLink = (machine: string, session: string, workspace: string) => sessionLink({ host: machine, session, workspace });
