// What Claude Code's prompts and tool results are made of.
import { HarnessCapabilityUnsupportedError, type HarnessV1Prompt, type HarnessV1StreamPart } from "@ai-sdk/harness";
import type { JSONValue } from "@ai-sdk/provider";
import type { SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk/browser";
import { z } from "zod";
import { attachmentText, promptContent } from "./define";
import { type BashOutput, nameTool } from "./claude-tools";

type ContentBlock = Exclude<SDKUserMessage["message"]["content"], string>[number];
type ToolResultBlock = Extract<ContentBlock, { type: "tool_result" }>;
export type ToolResultPart = Extract<HarnessV1StreamPart, { type: "tool-result" }>;
/** A user message, as much of it as its tool results need: its content, and the CLI's structured result. */
export type ToolResultsMessage = Pick<Extract<SDKMessage, { type: "user" }>, "message" | "tool_use_result">;

/**
 * A user message's tool results, the main agent's or a subagent's, as `tool-result` parts named as the harness
 * declares their tools; each call's name is forgotten from `toolNames` (the adapter's, by call id). The CLI's
 * structured result (`BashOutput`, …) belongs to the message's only tool result.
 */
export function toolResults(message: ToolResultsMessage, toolNames: Map<string, string>): ToolResultPart[] {
  const content = message.message.content;
  const blocks = Array.isArray(content) ? content.flatMap((block) => (block.type === "tool_result" ? [block] : [])) : [];
  return blocks.map((block) => {
    const nativeName = toolNames.get(block.tool_use_id) ?? "unknown";
    toolNames.delete(block.tool_use_id);
    const { toolName, dynamic } = nameTool(nativeName);
    const { result, isError } = toolResult(nativeName, block, blocks.length === 1 ? message.tool_use_result : undefined);
    return { type: "tool-result", toolCallId: block.tool_use_id, toolName, result, isError, dynamic };
  });
}

/**
 * A tool's result as the harness reports it: the CLI's `structured` one (`BashOutput`, …) where it sent one, else its
 * text. A command that exited non-zero is no error of the tool: it ran, and its result is its output and exit code
 * (the CLI says `Exit code 2` over its output), as Codex reports one. Other errors are their message alone, without
 * the CLI's `<tool_use_error>` tags.
 */
export function toolResult(nativeName: string, block: ToolResultBlock, structured: unknown): { result: NonNullable<JSONValue>; isError: boolean } {
  const text = typeof block.content === "string" ? block.content : (block.content ?? []).map((part) => ("text" in part ? part.text : "")).join("");
  if (!block.is_error) {
    const json = z.json().safeParse(structured);
    return { result: json.success && json.data !== null ? json.data : text, isError: false };
  }
  const message = text.replace(/<\/?tool_use_error>/g, "").replace(/^Error: /, "").trim();
  const exited = nativeName === "Bash" ? /^Exit code (\d+)\n?/.exec(message) : null;
  if (!exited) return { result: message || "The tool failed", isError: true };
  const output = { stdout: message.slice(exited[0].length), stderr: "", interrupted: false, exitCode: Number(exited[1]) } satisfies BashOutput;
  return { result: output, isError: false };
}
type ImageType = Extract<Extract<ContentBlock, { type: "image" }>["source"], { type: "base64" }>["media_type"];
const imageTypes: string[] = ["image/jpeg", "image/png", "image/gif", "image/webp"] satisfies ImageType[];
const isImageType = (type: string): type is ImageType => imageTypes.includes(type);

export function toContent(prompt: HarnessV1Prompt): SDKUserMessage["message"]["content"] {
  const content = promptContent(prompt);
  if (typeof content === "string") return content;
  return content.map((part): ContentBlock => {
    if (part.type === "text") return part;
    if (part.type === "file") return { type: "text", text: attachmentText(part) };
    if (!isImageType(part.mediaType)) throw new HarnessCapabilityUnsupportedError({ message: `Claude Code reads no ${part.mediaType} images.`, harnessId: "claude-code" });
    return { type: "image", source: { type: "base64", media_type: part.mediaType, data: part.data } };
  });
}
