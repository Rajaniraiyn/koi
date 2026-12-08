// What Codex's thread items and prompts are made of: tool calls and their results, skills, usage.
import type { JSONValue, LanguageModelV4Usage } from "@ai-sdk/provider";
import type { JsonValue } from "./codex-protocol/serde_json/JsonValue";
import type { CollabAgentStatus, PatchChangeKind, SkillMetadata, ThreadItem, TokenUsageBreakdown, TurnStatus, UserInput } from "./codex-protocol/v2";
import type { Server } from "./codex-server";
import { attachmentText, type Emit, promptContent } from "./define";
import { codexMentions } from "./mentions";
import { nameTool } from "./codex-tools";

export function toInput(content: ReturnType<typeof promptContent>): UserInput[] {
  if (typeof content === "string") return [{ type: "text", text: codexMentions(content), text_elements: [] }];
  return content.map((part) => {
    if (part.type === "text") return { type: "text", text: codexMentions(part.text), text_elements: [] };
    if (part.type === "file") return { type: "text", text: attachmentText(part), text_elements: [] };
    return { type: "image", url: `data:${part.mediaType};base64,${part.data}` };
  });
}

/** The enabled skills Codex finds for `cwd` (its own, the user's, the repository's, plugins'). */
export async function skillsIn(codex: Server, cwd: string | undefined): Promise<SkillMetadata[]> {
  const { data } = await codex.request("skills/list", { cwds: cwd ? [cwd] : [] });
  return data.flatMap((entry) => entry.skills).filter((skill) => skill.enabled);
}

/** A prompt naming skills as Codex's TUI sends it: `$name` in the text plus a `skill` input pointing at it. */
export async function withSkills(codex: Server, cwd: string | undefined, input: UserInput[]): Promise<UserInput[]> {
  const [first, ...rest] = input;
  if (first?.type !== "text" || !/(^\/|\$)[\w.:-]/.test(first.text)) return input;
  const skills = await skillsIn(codex, cwd).catch(() => []);
  const named = (name: string) => skills.find((skill) => skill.name === name);
  const leading = /^\/([\w.:-]+)/.exec(first.text);
  const text = leading && named(leading[1]) ? `$${first.text.slice(1)}` : first.text;
  const used = [...new Set([...text.matchAll(/\$([\w.:-]+)/g)].map((match) => match[1]))].flatMap((name) => named(name) ?? []);
  return [{ ...first, text }, ...rest, ...used.map((skill): UserInput => ({ type: "skill", name: skill.name, path: skill.path }))];
}

/** How a spawned agent stands, as a run's status (it is still running in `pendingInit` and `running`). */
/** A patch change as the file-change part names it. */
const fileEvent = { add: "create", delete: "delete", update: "modify" } as const satisfies Record<PatchChangeKind["type"], string>;
/** How a turn ended as the reply's finish reason (a turn still in progress is not an ending: it reads as an error). */
export const turnFinish = { completed: "stop", interrupted: "interrupted", failed: "error", inProgress: "error" } as const satisfies Record<TurnStatus, string>;
/** How a turn's end closes the subagent run it was. */
export const turnRun = { completed: "done", interrupted: "stopped", failed: "failed" } as const satisfies Partial<Record<TurnStatus, string>>;
export const agentStatus = { pendingInit: "running", running: "running", completed: "done", errored: "failed", notFound: "failed", interrupted: "stopped", shutdown: "stopped" } as const satisfies Record<CollabAgentStatus, string>;

export const addUsage = (a: TokenUsageBreakdown, b: TokenUsageBreakdown): TokenUsageBreakdown => ({
  totalTokens: a.totalTokens + b.totalTokens,
  inputTokens: a.inputTokens + b.inputTokens,
  cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
  cacheWriteInputTokens: a.cacheWriteInputTokens + b.cacheWriteInputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  reasoningOutputTokens: a.reasoningOutputTokens + b.reasoningOutputTokens,
});

/** Codex counts cached input inside `inputTokens`, and reasoning inside `outputTokens`. */
export const toUsage = (u: TokenUsageBreakdown): LanguageModelV4Usage => ({
  inputTokens: { total: u.inputTokens, noCache: Math.max(0, u.inputTokens - u.cachedInputTokens - u.cacheWriteInputTokens), cacheRead: u.cachedInputTokens, cacheWrite: u.cacheWriteInputTokens },
  outputTokens: { total: u.outputTokens, text: u.outputTokens - u.reasoningOutputTokens, reasoning: u.reasoningOutputTokens },
  raw: { ...u },
});

/** A thread item that is a tool call, named as the harness declares it; MCP tools as `mcp__<server>__<tool>`, as Claude Code names them. */
export function asTool(item: ThreadItem) {
  switch (item.type) {
    case "commandExecution": return { ...nameTool("shell"), input: { command: item.command, cwd: item.cwd, commandActions: item.commandActions } };
    case "fileChange": return { ...nameTool("fileChange"), input: { changes: item.changes } };
    case "webSearch": return { ...nameTool("web_search"), input: { query: item.query, action: item.action } };
    case "imageView": return { ...nameTool("imageView"), input: { path: item.path } };
    case "imageGeneration": return { ...nameTool("imageGeneration"), input: {} };
    case "mcpToolCall": return { ...nameTool(`mcp__${item.server}__${item.tool}`), input: item.arguments };
    case "dynamicToolCall": return { ...nameTool(item.tool), input: item.arguments };
  }
}

export function started(item: ThreadItem, emit: Emit) {
  const tool = asTool(item);
  if (tool) emit({ type: "tool-call", toolCallId: item.id, toolName: tool.toolName, nativeName: tool.nativeName, dynamic: tool.dynamic, input: JSON.stringify(tool.input), providerExecuted: true });
}

export function completed(item: ThreadItem, emit: Emit) {
  const tool = asTool(item);
  if (!tool) return;
  const { result, isError } = toolResult(item);
  emit({ type: "tool-result", toolCallId: item.id, toolName: tool.toolName, result, isError, dynamic: tool.dynamic });
  if (item.type === "fileChange" && !isError)
    for (const { kind, path } of item.changes) emit({ type: "file-change", event: fileEvent[kind.type], path });
}

/**
 * A tool item's result, as the harness reports it. A command ran whatever its exit code: a failed one's result is
 * its output, exit code and status, as a successful one's, and only a declined one is an error (as Claude Code's
 * Bash reports a non-zero exit). An error's result is a short message, never the item.
 */
export function toolResult(item: ThreadItem): { result: NonNullable<JSONValue>; isError: boolean } {
  const ok = (result: JsonValue) => ({ result: result ?? "", isError: false });
  const error = (message: string) => ({ result: message, isError: true });
  switch (item.type) {
    case "commandExecution":
      return item.status === "declined" ? error("Declined") : ok({ output: item.aggregatedOutput, exitCode: item.exitCode, status: item.status });
    case "fileChange":
      if (item.status === "declined") return error("Declined");
      return item.status === "failed" ? error("The patch did not apply") : ok({ status: item.status });
    case "webSearch":
      return ok({ action: item.action, results: item.results });
    case "imageView":
      return ok({ path: item.path });
    case "imageGeneration":
      if (item.failure?.type === "usageLimitExceeded") return error("Image generation usage limit reached");
      if (item.status === "failed") return error("Image generation failed");
      return ok({ revisedPrompt: item.revisedPrompt, generationId: item.generationId,
        ...(item.savedPath === undefined ? {} : { savedPath: item.savedPath }),
        ...("fileId" in item ? { fileId: item.fileId } : {}),
      });
    // An MCP tool's content blocks, as the model reads them (else its structured content).
    case "mcpToolCall":
      if (item.status === "failed" || item.error) return error(item.error?.message || "The tool failed");
      return ok(item.result?.content.length ? item.result.content : (item.result?.structuredContent ?? ""));
    case "dynamicToolCall": {
      const text = (item.contentItems ?? []).flatMap((content) => (content.type === "inputText" ? [content.text] : [])).join("\n");
      return item.status === "failed" || item.success === false ? error(text || "The tool failed") : ok(text);
    }
    default:
      return ok("");
  }
}
