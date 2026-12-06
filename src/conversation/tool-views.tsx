// How each tool call looks as a row: its icon, title, status and what opening it
// shows, by the tool's name. A tool is one entry of `views`; the typed parts come
// from the adapters' `builtinTools` and a new tool fails `bun check` until it has
// one. Other (dynamic, MCP) tools show their arguments and what they returned. A
// call's error is a short message (the row says it), never its data.
import { Bot, FilePen, FileSearch, FileText, Globe, ListTodo, MessageCircleQuestion, Plug, Terminal as TerminalIcon, Wrench } from "nsh-icon-lucide";
import { View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import type { ToolPart } from "../host/messages";
import { countsOf } from "./file-changes";
import { commandCard, command, diffs, fields, fileCard, files, hits, hitsOf, lines, ran, record, returned, shell, toolTitle, words } from "./tool-blocks";
import { resolvePath, shortPath } from "./scope";
import { type Todo, TodoList } from "./todos";

/**
 * A call's row: `status` says how a finished call ended where that is news (a command's exit code); `open`: shown open
 * (a plan, a question). `file`: the file it is about (`changed`: it changed it); `card`: what resting on it previews.
 */
export type Look = { icon: string; title: string; status?: string; detail?: JSX.Element; open?: boolean; file?: { path: string; changed?: boolean }; card?: JSX.Element };

/** Each tool's part, by its type. */
type ByType = { [P in ToolPart["type"]]: Extract<ToolPart, { type: P }> };
type Views = { [P in keyof ByType]: (part: ByType[P], workspace?: string) => Look };

/** A file call's look: its verb and path (relative to the workspace), its card the full path. */
function fileLook(icon: string, verb: string, path: string, workspace: string | undefined, changed: ToolPart | undefined, detail?: JSX.Element): Look {
  const full = resolvePath(path, workspace);
  return { icon, title: `${verb} ${shortPath(full, workspace)}`, detail, file: path ? { path: full, changed: !!changed } : undefined, card: path ? fileCard(full, changed && countsOf(changed)) : undefined };
}

const views: Views = {
  "tool-bash"(part) {
    const title = part.input?.command ?? "";
    const card = title.length > 60 || title.includes("\n") ? commandCard(title) : undefined;
    // Asking to run, the whole command, wrapped, so a long `rm` or `git push --force` is read before it is allowed.
    if (part.state === "approval-requested") return { icon: TerminalIcon, title, detail: command(title) };
    if (part.state !== "output-available") return { icon: TerminalIcon, title, card };
    // A command that exited non-zero still ran: its output, and its exit code as a quiet status.
    const { text, status } = ran(part.output);
    return { icon: TerminalIcon, title, status, card, detail: text.trim() ? shell(text) : undefined };
  },
  "tool-read": (part, workspace) => fileLook(FileText, "Read", part.input?.file_path ?? "", workspace, undefined),
  "tool-write": (part, workspace) => fileLook(FilePen, "Write", part.input?.file_path ?? "", workspace, part, diffs(part)),
  "tool-edit": (part, workspace) => fileLook(FilePen, "Edit", part.input?.file_path ?? "", workspace, part, diffs(part)),
  "tool-grep"(part) {
    const title = `Search “${part.input?.pattern ?? ""}”${part.input?.path ? ` in ${part.input.path}` : ""}`;
    if (part.state !== "output-available") return { icon: FileSearch, title };
    const out = part.output;
    if (!out.numFiles && !out.content) return { icon: FileSearch, title, status: "No matches" };
    return { icon: FileSearch, title, detail: out.content ? shell(out.content) : files(out.filenames) };
  },
  "tool-glob"(part) {
    const title = `Find ${part.input?.pattern ?? ""}`;
    if (part.state !== "output-available") return { icon: FileSearch, title };
    return { icon: FileSearch, title, status: part.output.numFiles ? undefined : "No matches", detail: files(part.output.filenames) };
  },
  "tool-webSearch"(part) {
    const input = part.input;
    const action = input && "action" in input ? input.action : undefined;
    const page = action && "url" in action ? action.url : undefined;
    const title = input?.query ? `Search the web: ${input.query}` : page ? `Open ${page}` : "Search the web";
    if (part.state !== "output-available") return { icon: Globe, title };
    const found = hitsOf(part.output.results ?? []);
    // Claude Code's results also hold its words about them.
    const said = "action" in part.output ? [] : part.output.results.flatMap((result) => (typeof result === "string" ? [result] : []));
    return { icon: Globe, title, detail: found.length || said.length ? <View class="gap-2">{hits(found)}{said.length ? words(said.join("\n\n")) : undefined}</View> : undefined };
  },
  "tool-WebFetch"(part) {
    const title = `Fetch ${part.input?.url ?? ""}`;
    if (part.state !== "output-available") return { icon: Globe, title };
    const { code, codeText, result } = part.output;
    return { icon: Globe, title, status: code >= 400 ? `${code} ${codeText}` : undefined, detail: result ? words(result) : undefined };
  },
  "tool-Agent"(part) {
    const title = `Agent: ${part.input?.description ?? ""}`;
    if (part.state !== "output-available") return { icon: Bot, title };
    const out = part.output;
    if (out.status !== "completed") return { icon: Bot, title, status: "In the background" };
    const report = out.content.map((block) => block.text).join("\n\n");
    return { icon: Bot, title, detail: report ? words(report) : undefined };
  },
  "tool-TodoWrite": (part) => ({
    icon: ListTodo,
    title: "Plan",
    open: true,
    detail: <TodoList todos={(part.input?.todos ?? []).map((todo) => ({ text: (todo?.status === "in_progress" && todo.activeForm) || (todo?.content ?? ""), status: todo?.status ?? "pending" }))} />,
  }),
  "tool-update_plan"(part) {
    const steps = (part.input?.plan ?? []).map((step): Todo => ({ text: step?.step ?? "", status: step?.status === "inProgress" ? "in_progress" : (step?.status ?? "pending") }));
    const explanation = part.input?.explanation;
    return { icon: ListTodo, title: "Plan", open: true, detail: <View class="gap-2">{explanation ? words(explanation) : undefined}<TodoList todos={steps} /></View> };
  },
  "tool-AskUserQuestion": (part) => ({
    icon: MessageCircleQuestion,
    title: part.input?.questions?.[0]?.question ?? "Question",
    open: true,
    detail: lines((part.input?.questions?.[0]?.options ?? []).map((option) => option?.label ?? "")),
  }),
  "tool-fileChange"(part, workspace) {
    const paths = (part.input?.changes ?? []).map((change) => change?.path ?? "");
    if (paths.length === 1) return fileLook(FilePen, "Edit", paths[0], workspace, part, diffs(part));
    const full = paths.map((path) => resolvePath(path, workspace));
    return { icon: FilePen, title: `Edit ${full.map((path) => shortPath(path, workspace)).join(", ")}`, detail: diffs(part), card: fileCard(full.join("\n"), countsOf(part)) };
  },
  "tool-spawnAgent"(part) {
    const said = part.input?.agentPath || part.input?.prompt?.split("\n", 1)[0] || "";
    return { icon: Bot, title: said ? `Agent: ${said}` : "Agent", detail: part.input?.prompt ? words(part.input.prompt) : undefined };
  },
  "dynamic-tool"(part) {
    const args = record(part.input);
    const given = args?.length ? fields(args) : undefined;
    const result = part.state === "output-available" ? returned(part.output) : undefined;
    return { icon: part.toolName.startsWith("mcp__") ? Plug : Wrench, title: toolTitle(part.toolName), detail: given || result ? <View class="gap-2">{given}{result}</View> : undefined };
  },
};

/** The look of a call, from its tool's entry of `views`. */
function viewOf<P extends keyof ByType>(type: P, part: ByType[P], workspace?: string): Look {
  return views[type](part, workspace);
}
export const look = (part: ToolPart, workspace?: string) => viewOf(part.type, part, workspace);
