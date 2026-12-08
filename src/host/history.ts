import type { UserContent } from "ai";
import type { HarnessV1Prompt } from "@ai-sdk/harness";
import { getToolName, isToolUIPart } from "ai";
import type { AgentMessage, AgentPart } from "./messages";
import { inlineImage } from "./attachments";

export function promptFile(part: Extract<AgentPart, { type: "file" }>): Exclude<UserContent, string>[number] {
  return inlineImage(part.mediaType)
    ? { type: "image", image: part.url, mediaType: part.mediaType }
    : { type: "file", data: part.url, mediaType: part.mediaType, filename: part.filename };
}

/** Add prior UI messages to the first prompt to a new runtime, with tool results kept as text. */
export async function handoffPrompt(
  messages: readonly AgentMessage[],
  prompt: HarnessV1Prompt,
  older?: AsyncIterable<readonly AgentMessage[]>,
): Promise<HarnessV1Prompt> {
  const pages = [historyContent(messages)];
  if (older) {
    // Each page is chronological, but pages arrive newest first. Retain the projected parts only.
    for await (const page of older) pages.push(historyContent(page));
  }
  if (pages.every((page) => !page.length)) return prompt;
  const content: Exclude<UserContent, string> = [
    { type: "text", text: "The following transcript is prior conversation context. Continue with the new user message after it." },
  ];
  for (let index = pages.length - 1; index >= 0; index--) {
    for (const part of pages[index]) content.push(part);
  }
  content.push({ type: "text", text: "New user message" });
  const fresh = typeof prompt === "string" ? prompt : prompt.content;
  if (typeof fresh === "string") content.push({ type: "text", text: fresh });
  else for (const part of fresh) content.push(part);
  return { role: "user", content };
}

function historyContent(messages: readonly AgentMessage[]): Exclude<UserContent, string> {
  const content: Exclude<UserContent, string> = [];
  const text: string[] = [];
  const flushAssistant = () => {
    if (!text.length) return;
    content.push({ type: "text", text: "Prior assistant message" }, { type: "text", text: text.join("\n\n") });
    text.length = 0;
  };
  const addUser = (parts: readonly AgentPart[]) => {
    const first = content.length;
    content.push({ type: "text", text: "Prior user message" });
    for (const part of parts) {
      if (part.type === "text" && part.text) content.push({ type: "text", text: part.text });
      else if (part.type === "file") content.push(promptFile(part));
    }
    if (content.length === first + 1) content.pop();
  };
  for (const message of messages) {
    if (message.role === "user") {
      addUser(message.parts);
      continue;
    }
    if (message.role !== "assistant") continue;
    for (const part of message.parts) {
      if (part.type === "text" && part.text) text.push(part.text);
      else if (part.type === "steering-message") {
        flushAssistant();
        addUser(part.parts);
      } else if (isToolUIPart(part)) {
        const output = part.state === "output-available" ? part.output
          : part.state === "output-error" ? part.errorText
          : part.state === "output-denied" ? "Denied" : undefined;
        if (output !== undefined) text.push(`Tool ${getToolName(part)}: ${JSON.stringify({ input: part.input, output })}`);
      }
    }
    flushAssistant();
  }
  return content;
}
