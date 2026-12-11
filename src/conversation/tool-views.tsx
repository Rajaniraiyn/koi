// One `views` entry per tool; a new builtin tool fails `bun check` until it has one.
import { View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import type { ToolPart } from "../host/messages";
import { command, diffs, fields, files, hits, hitsOf, lines, ran, record, returned, shell, toolTitle, words } from "./tool-blocks";
import { resolvePath, shortPath } from "../lib/path";
import { type Todo, TodoList } from "./todos";
import { WholeOutput } from "./tool-body";
import { acpKindOf } from "../harness/acp-tools";
import * as icon from "../ui/icon";

/** A call's row. `status` is news about a finished call (an exit code); `open` shows it expanded; `file` is its file and
 * `subject` the end of the title that names it (the row's link to the file in a panel). Nothing is only on hover: what a
 * title cuts short (a long command) is the first thing its row opens to. */
export type Look = { icon: string; title: string; status?: string; detail?: JSX.Element; open?: boolean; file?: { path: string; changed?: boolean }; subject?: string };

type ByType = { [P in ToolPart["type"]]: Extract<ToolPart, { type: P }> };
type Views = { [P in keyof ByType]: (part: ByType[P], workspace?: string) => Look };

/** Only a call that went through changed its file: a failed or denied edit has no diff and no counts. */
const succeeded = (part: ToolPart) => (part.state === "output-available" ? part : undefined);

/** `edit` is the call when it edits the file (none for a read); it counts as a change once it succeeded. */
function fileLook(icon: string, verb: string, path: string, workspace: string | undefined, edit: ToolPart | undefined, detail?: JSX.Element): Look {
  const full = resolvePath(path, workspace);
  const short = shortPath(full, workspace);
  return { icon, title: `${verb} ${short}`, detail, file: path ? { path: full, changed: !!(edit && succeeded(edit)) } : undefined, subject: path ? short : undefined };
}

/** A call of an ACP agent's kind with no view of Claude Code's or Codex's (delete, move, think, switch mode, other): the table's icon and verb, over what the call acts on. */
function acpLook(kind: NonNullable<ReturnType<typeof acpKindOf>>, part: Extract<ToolPart, { type: "dynamic-tool" }>): Look {
  const input = record(part.input) ? Object.fromEntries(record(part.input) ?? []) : {};
  const subject = typeof input.subject === "string" ? input.subject : undefined;
  const title = [kind.verb, subject].filter(Boolean).join(" ") || (typeof input.title === "string" && input.title) || "Tool";
  const args = record(input.input);
  const output = part.state === "output-available" ? part.output : undefined;
  const hasOutput = typeof output === "string" ? !!output.trim() : output != null;
  const detail = args?.length || hasOutput ? () => <View class="gap-2">{args?.length ? fields(args) : undefined}{returned(output)}</View> : undefined;
  return { icon: kind.icon, title, detail };
}

const views: Views = {
  "tool-bash"(part) {
    const title = part.input?.command || "Run command";
    // A command the title cuts short is the first thing its row opens to, a few lines of it (all of it to approve it);
    // a short one is the title already.
    const long = title.length > 60 || title.includes("\n");
    if (part.state === "approval-requested") return { icon: icon.terminal, title, detail: title.length > 40 || title.includes("\n") ? command(title) : undefined };
    const whole = long ? command(title, "Command", "line-clamp-4") : undefined;
    if (part.state !== "output-available") return { icon: icon.terminal, title, detail: whole };
    // A non-zero exit still ran: show its output, with the exit code as status.
    const { text, status } = ran(part.output);
    const output = text.trim() ? shell(text) : undefined;
    return { icon: icon.terminal, title, status, detail: whole && output ? <View class="gap-2">{whole}{output}</View> : (whole ?? output) };
  },
  "tool-read"(part, workspace) {
    const out = part.state === "output-available" ? part.output : undefined;
    const text = typeof out === "string" ? out : out?.type === "text" ? out.file?.content : undefined;
    return fileLook(icon.file, "Read", part.input?.file_path ?? "", workspace, undefined, text?.trim() ? command(text.trimEnd(), "File contents", "line-clamp-8") : undefined);
  },
  "tool-write": (part, workspace) => fileLook(icon.fileEdit, "Write", part.input?.file_path ?? "", workspace, part, diffs(part)),
  "tool-edit": (part, workspace) => fileLook(icon.fileEdit, "Edit", part.input?.file_path ?? "", workspace, part, diffs(part)),
  "tool-grep"(part) {
    const title = `Search “${part.input?.pattern ?? ""}”${part.input?.path ? ` in ${part.input.path}` : ""}`;
    if (part.state !== "output-available") return { icon: icon.fileSearch, title };
    const out = part.output;
    if (typeof out === "string") return { icon: icon.fileSearch, title, detail: returned(out) };
    if (!out.numFiles && !out.content) return { icon: icon.fileSearch, title, status: "No matches" };
    return { icon: icon.fileSearch, title, detail: out.content ? shell(out.content) : files(out.filenames ?? []) };
  },
  "tool-glob"(part) {
    const title = `Find ${part.input?.pattern ?? ""}`;
    if (part.state !== "output-available") return { icon: icon.fileSearch, title };
    const out = part.output;
    if (typeof out === "string") return { icon: icon.fileSearch, title, detail: returned(out) };
    return { icon: icon.fileSearch, title, status: out.numFiles ? undefined : "No matches", detail: files(out.filenames ?? []) };
  },
  "tool-webSearch"(part) {
    const input = part.input;
    const action = input && typeof input === "object" && "action" in input ? input.action : undefined;
    const page = action && typeof action === "object" && "url" in action ? action.url : undefined;
    const title = input?.query ? `Search the web: ${input.query}` : page ? `Open ${page}` : "Search the web";
    if (part.state !== "output-available") return { icon: icon.web, title };
    const out = part.output;
    if (typeof out === "string") return { icon: icon.web, title, detail: returned(out) };
    const results = Array.isArray(out.results) ? out.results : [];
    const found = hitsOf(results);
    // Claude Code's results also hold prose.
    const said = "action" in out ? [] : results.flatMap((result) => (typeof result === "string" ? [result] : []));
    return { icon: icon.web, title, detail: found.length || said.length ? <View class="gap-2">{hits(found)}{said.length ? words(said.join("\n\n")) : undefined}</View> : undefined };
  },
  "tool-WebFetch"(part) {
    const title = `Fetch ${part.input?.url ?? ""}`;
    if (part.state !== "output-available") return { icon: icon.web, title };
    const out = part.output;
    if (typeof out === "string") return { icon: icon.web, title, detail: returned(out) };
    const { code, codeText, result } = out;
    return { icon: icon.web, title, status: code >= 400 ? `${code} ${codeText}` : undefined, detail: result ? words(result) : undefined };
  },
  "tool-imageView": (part, workspace) => fileLook(icon.image, "View image", part.input?.path ?? "", workspace, undefined),
  "tool-imageGeneration"(part, workspace) {
    if (part.state !== "output-available") return { icon: icon.image, title: "Generate image" };
    const { savedPath, revisedPrompt } = part.output;
    const detail = revisedPrompt ? lines([revisedPrompt]) : savedPath ? files([shortPath(savedPath, workspace)]) : undefined;
    return savedPath ? fileLook(icon.image, "Generated image", savedPath, workspace, undefined, detail) : { icon: icon.image, title: "Generated image", detail };
  },
  "tool-Agent"(part) {
    const title = `Agent: ${part.input?.description ?? ""}`;
    if (part.state !== "output-available") return { icon: icon.agent, title };
    const out = part.output;
    if (typeof out === "string") return { icon: icon.agent, title, detail: returned(out) };
    if (out.status !== "completed") return { icon: icon.agent, title, status: "In the background" };
    const report = Array.isArray(out.content) ? out.content.map((block) => block?.text).join("\n\n") : undefined;
    return { icon: icon.agent, title, detail: report ? words(report) : undefined };
  },
  "tool-TodoWrite": (part) => ({
    icon: icon.plan,
    title: "Plan",
    detail: <TodoList todos={(part.input?.todos ?? []).map((todo) => ({ text: (todo?.status === "in_progress" && todo.activeForm) || (todo?.content ?? ""), status: todo?.status ?? "pending" }))} />,
  }),
  "tool-update_plan"(part) {
    const steps = (part.input?.plan ?? []).map((step): Todo => ({ text: step?.step ?? "", status: step?.status === "inProgress" ? "in_progress" : (step?.status ?? "pending") }));
    const explanation = part.input?.explanation;
    return { icon: icon.plan, title: "Plan", detail: <View class="gap-2">{explanation ? words(explanation) : undefined}<TodoList todos={steps} /></View> };
  },
  "tool-AskUserQuestion": (part) => ({
    icon: icon.question,
    // The reply's question card shows it (`atoms`); this row is for a call that was never asked.
    open: true,
    detail: lines((part.input?.questions?.[0]?.options ?? []).map((option) => option?.label ?? "")),
    title: part.input?.questions?.[0]?.question ?? "Question",
  }),
  "tool-fileChange"(part, workspace) {
    const paths = (part.input?.changes ?? []).map((change) => change?.path ?? "");
    if (paths.length === 1) return fileLook(icon.fileEdit, "Edit", paths[0], workspace, part, diffs(part));
    const full = paths.map((path) => resolvePath(path, workspace));
    return { icon: icon.fileEdit, title: `Edit ${full.map((path) => shortPath(path, workspace)).join(", ")}`, detail: diffs(part) };
  },
  "tool-spawnAgent"(part) {
    const said = part.input?.agentPath || part.input?.prompt?.split("\n", 1)[0] || "";
    return { icon: icon.agent, title: said ? `Agent: ${said}` : "Agent", detail: part.input?.prompt ? words(part.input.prompt) : undefined };
  },
  "dynamic-tool"(part) {
    const acp = acpKindOf(part.toolName);
    if (acp) return acpLook(acp, part);
    const args = record(part.input);
    const output = part.state === "output-available" ? part.output : undefined;
    const hasOutput = typeof output === "string" ? !!output.trim() : output != null;
    const detail = args?.length || hasOutput
      ? () => <View class="gap-2">{args?.length ? fields(args) : undefined}{returned(output)}</View>
      : undefined;
    return { icon: part.toolName.startsWith("mcp__") ? icon.plugin : icon.tool, title: toolTitle(part.toolName), detail };
  },
};

function viewOf<P extends keyof ByType>(type: P, part: ByType[P], workspace?: string): Look {
  return views[type](part, workspace);
}
/** `part` with the whole `output` the store kept apart: JSON the store wrote from this very call, taken as its page is. */
const entire = (part: ToolPart, output: unknown) => ({ ...part, body: undefined, output }) as ToolPart;

/** A call's row. One whose output the store holds only a preview of (`ToolBody`) draws the preview, and once opened the whole output. */
export function look(part: ToolPart, workspace?: string): Look {
  const shown = viewOf(part.type, part, workspace);
  const { body } = part;
  if (!body || !shown.detail) return shown;
  const preview = shown.detail;
  return { ...shown, detail: () => <WholeOutput body={body} preview={preview} whole={(output) => viewOf(part.type, entire(part, output), workspace).detail} /> };
}
