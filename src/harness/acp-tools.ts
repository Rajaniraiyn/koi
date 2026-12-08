// ACP's tool vocabulary, in one table. An ACP agent says what a call is with a `kind` (read, edit, delete, move, search,
// execute, think, fetch, switch_mode, other), a title, locations, `rawInput`/`rawOutput` and `content` (text, diffs, a
// terminal). Koi's views draw the tools of Claude Code and Codex (`tool-views.tsx`); a kind that is one of those becomes
// that tool, its input and output in the shape the view reads, and every other kind is a dynamic tool the view draws with
// this table's icon and verb. Nothing else in Koi names an ACP kind.
import { ArrowRight, Brain, Shield, Terminal, Trash2, Wrench } from "nsh-icon-lucide";
import type { JSONValue } from "@ai-sdk/provider";
import type { AcpTool } from "./acp-connection";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** `value` as JSON, its undefined members left out; none where it has no JSON form. */
const flat = (value: unknown): JSONValue | undefined => {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** What a call says of itself, read once: its input as a record, its paths, its text and its diffs. */
type Call = {
  title?: string;
  raw: Record<string, unknown>;
  path?: string;
  diffs: { path: string; oldText?: string; newText: string }[];
  text: string;
  tool: AcpTool;
};

const first = (raw: Record<string, unknown>, ...keys: string[]) => {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
};

function callOf(tool: AcpTool): Call {
  const raw = isRecord(tool.rawInput) ? tool.rawInput : {};
  const diffs = (tool.content ?? []).flatMap((part): Call["diffs"] => {
    const { type, path, oldText, newText }: Record<string, unknown> = part;
    return type === "diff" && typeof path === "string" && typeof newText === "string" ? [{ path, oldText: typeof oldText === "string" ? oldText : undefined, newText }] : [];
  });
  const text = (tool.content ?? [])
    .flatMap((part) => (part.type === "content" && isRecord(part.content) && part.content.type === "text" && typeof part.content.text === "string" ? [part.content.text] : []))
    .join("\n");
  const path = first(raw, "filePath", "file_path", "path") ?? tool.locations?.find((place) => place.path)?.path ?? diffs[0]?.path;
  return { title: tool.title ?? undefined, raw, path, diffs, text, tool };
}

/** A call's result as text: what the agent returned, else the text its content carried. */
function resultText({ tool, text }: Call): string {
  const out = tool.rawOutput;
  if (typeof out === "string") return out;
  if (isRecord(out)) {
    const said = first(out, "output", "aggregated_output", "formatted_output", "content", "text", "stdout");
    if (said !== undefined) return said;
    const both = [out.stdout, out.stderr].filter((each): each is string => typeof each === "string" && !!each).join("\n");
    if (both) return both;
  }
  return text;
}

/** A command's exit code where the agent reports it. */
function exitOf({ tool }: Call): number | undefined {
  const out = tool.rawOutput;
  if (!isRecord(out)) return undefined;
  const meta = isRecord(out.metadata) ? out.metadata : {};
  for (const value of [out.exitCode, out.exit_code, out.exit, meta.exit, meta.exitCode]) if (typeof value === "number") return value;
  return undefined;
}

type Native = {
  /** The tool of Claude Code's and Codex's views it is drawn as. */
  name: "bash" | "read" | "write" | "edit" | "grep" | "WebFetch";
  input: (call: Call) => Record<string, unknown>;
  output: (call: Call) => unknown;
};

type Kind = {
  icon: string;
  /** The row's verb when it is a dynamic tool: "Delete src/a.ts". */
  verb: string;
  /** What the call acts on: a path, a command, a query. */
  subject: (call: Call) => string | undefined;
  native?: (call: Call) => Native | undefined;
  /** The call has not said enough to be drawn yet: its input arrives with a later update. */
  waits?: (call: Call) => boolean;
};

const search = (call: Call) => first(call.raw, "pattern", "query", "q", "regex") ?? call.title;

/** The one table: every ACP kind, and what a kind this table does not know falls back to (`other`). */
export const acpKinds: Record<string, Kind> = {
  execute: {
    icon: Terminal, verb: "Run", subject: (call) => first(call.raw, "command", "cmd") ?? call.title,
    native: (call) => ({
      name: "bash",
      input: () => ({ command: first(call.raw, "command", "cmd") ?? call.title ?? "" }),
      output: (done) => ({ output: resultText(done), exitCode: exitOf(done) }),
    }),
  },
  read: {
    icon: Wrench, verb: "Read", subject: (call) => call.path ?? call.title,
    native: (call) => ({ name: "read", input: () => ({ file_path: call.path ?? "" }), output: (done) => resultText(done) }),
  },
  edit: {
    icon: Wrench, verb: "Edit", subject: (call) => call.path ?? call.title,
    // A file with no old text is a new one: the Write view, with the whole text as its diff.
    native: (call) => {
      const diff = call.diffs[0];
      const before = diff ? diff.oldText : first(call.raw, "oldString", "old_string", "oldText");
      const after = diff ? diff.newText : first(call.raw, "newString", "new_string", "newText", "content");
      const created = !before && (!!diff || first(call.raw, "content") !== undefined);
      return {
        name: created ? "write" : "edit",
        input: () => (created ? { file_path: call.path ?? "", content: after ?? "" } : { file_path: call.path ?? "", old_string: before ?? "", new_string: after ?? "" }),
        output: (done) => resultText(done),
      };
    },
    waits: (call) => !call.diffs.length && first(call.raw, "oldString", "old_string", "oldText", "newString", "new_string", "newText", "content") === undefined,
  },
  delete: { icon: Trash2, verb: "Delete", subject: (call) => call.path ?? call.title },
  move: {
    icon: ArrowRight, verb: "Move",
    subject: (call) => {
      const from = first(call.raw, "from", "source", "oldPath", "old_path");
      const to = first(call.raw, "to", "destination", "newPath", "new_path");
      return from && to ? `${from} to ${to}` : (call.path ?? call.title);
    },
  },
  search: {
    icon: Wrench, verb: "Search", subject: search,
    native: (call) => ({ name: "grep", input: () => ({ pattern: search(call) ?? "", path: first(call.raw, "path", "directory", "dir") }), output: (done) => resultText(done) }),
  },
  fetch: {
    icon: Wrench, verb: "Fetch", subject: (call) => first(call.raw, "url", "uri") ?? call.title,
    native: (call) => ({ name: "WebFetch", input: () => ({ url: first(call.raw, "url", "uri") ?? call.title ?? "" }), output: (done) => resultText(done) }),
  },
  think: { icon: Brain, verb: "Think", subject: (call) => call.title },
  switch_mode: { icon: Shield, verb: "Switch mode", subject: (call) => call.title },
  other: { icon: Wrench, verb: "", subject: (call) => call.title },
};

/** The prefix of the dynamic tools: `acp:delete`. The unknown kind keeps its own word after it. */
const prefix = "acp:";
export const acpKindOf = (toolName: string): (Kind & { kind: string }) | undefined =>
  toolName.startsWith(prefix) ? { ...(acpKinds[toolName.slice(prefix.length)] ?? acpKinds.other), kind: toolName.slice(prefix.length) } : undefined;

/** What the host's call event says of the call: its tool, whether the views draw it as a tool of their own, and its input. */
export function acpCall(tool: AcpTool) {
  const call = callOf(tool);
  const kind = acpKinds[tool.kind ?? ""] ?? acpKinds.other;
  const native = kind.native?.(call);
  if (native) return { toolName: native.name, dynamic: false, input: native.input(call), call, native };
  const subject = kind.subject(call);
  return { toolName: `${prefix}${tool.kind || "other"}`, dynamic: true, input: { title: call.title, subject, input: flat(tool.rawInput), locations: flat(tool.locations) }, call, native: undefined };
}

/** A finished call's result, in the shape its tool's view reads. */
export function acpResult(tool: AcpTool, native: Native | undefined): NonNullable<JSONValue> {
  const call = callOf(tool);
  return flat(native ? native.output(call) : (tool.rawOutput ?? resultText(call))) ?? resultText(call);
}

/** Whether the call can be drawn: not before the agent said what it is for (its first update is often bare, and an edit's diff may follow it). */
export function acpReady(tool: AcpTool): boolean {
  if (tool.status === "completed" || tool.status === "failed" || tool.status === "cancelled") return true;
  const call = callOf(tool);
  if (acpKinds[tool.kind ?? ""]?.waits?.(call)) return false;
  return tool.status !== "pending" || Object.keys(call.raw).length > 0 || !!call.diffs.length || !!call.text || !!call.path;
}
