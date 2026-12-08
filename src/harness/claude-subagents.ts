// A Claude Code turn's subagents, from the CLI's messages.
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk/browser";
import { type ToolResultPart, toolResults, type ToolResultsMessage } from "./claude-content";
import { nameTool } from "./claude-tools";
import { type Emit, nestUnder, type SubagentEvent, subagentPart } from "./define";

/**
 * What a headless CLI (2.1.x) sends when the session's custom title is set or
 * changes (`--name`, a `rename_session` from claude.ai or the host, a /rename
 * before a resume), and at startup when it already has one; the Agent SDK's
 * `SDKMessage` does not type it yet. Its own generated titles (the JSONL's
 * `ai-title`) are made only by the interactive CLI, or on a
 * `generate_session_title` control request, and are never sent.
 */
export type SessionTitleChanged = { type: "system"; subtype: "session_title_changed"; title: string; uuid?: string; session_id?: string };


/** Claude Code's tools that start a subagent: Agent, once Task. */
export const agentTools = ["Agent", "Task"];
type TaskMessage = Extract<SDKMessage, { type: "system"; subtype: "task_started" | "task_progress" | "task_updated" | "task_notification" }>;
/** A task message, as much of it as a subagent's run reads. */
type TaskNews = TaskMessage extends infer M ? (M extends TaskMessage ? Omit<M, "type" | "uuid" | "session_id"> : never) : never;
const isTask = (message: SDKMessage | SessionTitleChanged): message is TaskMessage =>
  message.type === "system" && ["task_started", "task_progress", "task_updated", "task_notification"].includes(message.subtype);
type AssistantBlock = Extract<SDKMessage, { type: "assistant" }>["message"]["content"][number];
/** An assistant message's block, as much of it as a subagent's step reads: its words, its thoughts, its calls; other kinds by their type alone. */
type StepBlock =
  | Pick<Extract<AssistantBlock, { type: "text" }>, "type" | "text">
  | Pick<Extract<AssistantBlock, { type: "thinking" }>, "type" | "thinking">
  | Pick<Extract<AssistantBlock, { type: "tool_use" }>, "type" | "id" | "name" | "input">
  | { type: Exclude<AssistantBlock["type"], "text" | "thinking" | "tool_use"> };
const field = (value: unknown, key: string): unknown => (typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined);
/** How a task patch that ends the run says so; its other statuses leave the run as it was. */
const patchEnding: Partial<Record<string, "done" | "failed" | "stopped">> = { completed: "done", failed: "failed", killed: "stopped" };
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined);

/**
 * A turn's subagents: their messages (with a `parent_tool_use_id`) as steps under the Agent call that started them
 * (`nestUnder`), whole (the CLI streams no subagent's deltas); and what the Agent call, its result and the task_*
 * messages say of each run (`subagentPart`). `toolNames` is the adapter's, by call id. `message` takes the CLI's
 * messages; `task`, `said` and `answered` are what it makes of them, each typed by only what it reads.
 */
export function subagentSteps(emit: Emit, toolNames: Map<string, string>) {
  /** The Agent calls of the session, and the call of each task (a subagent's `agentID` is its task's id). */
  const calls = new Set<string>();
  const tasks = new Map<string, string>();
  /** Subagents' calls already sent, so a call that asked first is not sent again. */
  const sent = new Set<string>();
  /** Runs that go on in the background and have not ended: what `abandon` stops. */
  const going = new Set<string>();
  /** A change to a run, kept track of: whether it goes on in the background. */
  const run = (id: string, change: Omit<SubagentEvent, "type" | "toolCallId">) => {
    if (change.background) going.add(id);
    if (change.background === false || (change.status && change.status !== "running")) going.delete(id);
    emit(subagentPart(id, change));
  };
  /** A subagent's call, under its parent; none: among the main agent's calls. */
  const call = (parent: string | undefined, id: string, name: string, input: unknown) => {
    if (sent.has(id)) return;
    sent.add(id);
    toolNames.set(id, name);
    const part = { type: "tool-call", toolCallId: id, ...nameTool(name), input: JSON.stringify(input), providerExecuted: true } as const;
    emit(parent ? nestUnder(part, parent) : part);
    started(id, name, input, parent);
  };
  /** An Agent call starts a run, a run of the subagent `parent` (the call's own `parent_tool_use_id`) or, with none, of the main agent. */
  function started(id: string, name: string, input: unknown, parent?: string) {
    if (!agentTools.includes(name)) return;
    calls.add(id);
    const subagentType = text(field(input, "subagent_type"));
    run(id, { status: "running", parentRunId: parent, description: text(field(input, "description")), agentType: subagentType, prompt: text(field(input, "prompt")), model: text(field(input, "model")) });
  }
  /** A task's news, for the run of the Agent call it belongs to. */
  function task(news: TaskNews) {
    const id = news.subtype === "task_updated" ? tasks.get(news.task_id) : (news.tool_use_id ?? tasks.get(news.task_id));
    if (!id || !calls.has(id)) return;
    tasks.set(news.task_id, id);
    const usage = (reported: { total_tokens: number; tool_uses: number; duration_ms: number } | undefined) =>
      reported && { totalTokens: reported.total_tokens, toolUses: reported.tool_uses, durationMs: reported.duration_ms };
    switch (news.subtype) {
      case "task_started":
        return run(id, { description: news.description || undefined, agentType: news.subagent_type, prompt: news.prompt, background: news.is_backgrounded });
      case "task_progress":
        return run(id, { usage: usage(news.usage), summary: news.summary });
      case "task_updated": {
        const { status, is_backgrounded, error } = news.patch;
        const ended = status && patchEnding[status];
        return run(id, { status: ended, background: is_backgrounded, error });
      }
      case "task_notification":
        return run(id, { status: news.status === "completed" ? "done" : news.status, result: text(news.summary), usage: usage(news.usage) });
    }
  }
  /** What a subagent said (its message `uuid`): its words and thoughts, and its calls. */
  function said(parent: string, uuid: string, blocks: readonly StepBlock[]) {
    blocks.forEach((block, index) => {
      const id = `${uuid}:${index}`;
      const words = (kind: "text" | "reasoning", delta: string) => {
        emit(nestUnder({ type: `${kind}-start`, id }, parent));
        emit(nestUnder({ type: `${kind}-delta`, id, delta }, parent));
        emit(nestUnder({ type: `${kind}-end`, id }, parent));
      };
      if (block.type === "text" && block.text) words("text", block.text);
      else if (block.type === "thinking" && block.thinking) words("reasoning", block.thinking);
      else if (block.type === "tool_use") call(parent, block.id, block.name, block.input);
    });
  }
  /** What a subagent's calls returned. */
  function answered(parent: string, message: ToolResultsMessage) {
    for (const part of toolResults(message, toolNames)) (emit(nestUnder(part, parent)), returned(part));
  }
  return {
    /** A message of a subagent, or of its task: true once handled (the main conversation's own are not). */
    message(message: SDKMessage | SessionTitleChanged) {
      if (isTask(message)) return (task(message), true);
      const parent = "parent_tool_use_id" in message ? message.parent_tool_use_id : null;
      if (!parent) return false;
      if (message.type === "assistant") said(parent, message.uuid, message.message.content);
      else if (message.type === "user") answered(parent, message);
      return true;
    },
    task,
    said,
    answered,
    /** The main agent called `name`: an Agent call starts a run (a subagent's own calls come through `said`). */
    started: (id: string, name: string, input: unknown) => started(id, name, input),
    /** The Agent call whose run a subagent (by its `agentID`) is; none for the main agent or one whose task is not known yet. */
    parent: (agentID: string | undefined) => (agentID ? tasks.get(agentID) : undefined),
    /** A subagent's call asks for approval: its part, if its message has not come yet, under the subagent whose task asks. */
    asking(name: string, input: unknown, id: string, agentID: string | undefined) {
      // A subagent whose task is not known yet asks among the main agent's calls: an approval with no call to stand
      // on would fail the turn.
      if (agentID) call(tasks.get(agentID), id, name, input);
    },
    returned,
    /** The CLI that ran them is gone: every background run still going stopped with it. */
    abandon(error: string) {
      for (const id of going) run(id, { status: "stopped", error });
    },
  };
  /** An Agent call returned: its report and totals (a foreground run's end), that it runs on in the background, or its error. */
  function returned({ toolCallId: id, result, isError }: ToolResultPart) {
    if (!calls.has(id)) return;
    if (isError) return run(id, { status: "failed", error: text(result) ?? "The agent failed" });
    const status = field(result, "status");
    if (status === "async_launched" || status === "remote_launched") return run(id, { background: true });
    const content = field(result, "content");
    const report = Array.isArray(content) ? content.flatMap((block) => (typeof field(block, "text") === "string" ? [String(field(block, "text"))] : [])).join("\n\n") : text(result);
    const number = (key: string) => (typeof field(result, key) === "number" ? Number(field(result, key)) : undefined);
    run(id, { status: "done", result: report || undefined, usage: { totalTokens: number("totalTokens"), toolUses: number("totalToolUseCount"), durationMs: number("totalDurationMs") } });
  }
}
