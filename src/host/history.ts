import type { ModelMessage, UserContent } from "ai";
import type { HarnessV1Prompt } from "@ai-sdk/harness";
import { getToolName, isToolUIPart } from "ai";
import type { AgentMessage, AgentPart } from "./messages";
import { inlineImage } from "./attachments";

export function promptFile(part: Extract<AgentPart, { type: "file" }>): Exclude<UserContent, string>[number] {
  return inlineImage(part.mediaType)
    ? { type: "image", image: part.url, mediaType: part.mediaType }
    : { type: "file", data: part.url, mediaType: part.mediaType, filename: part.filename };
}

/** Portable context from the visible transcript. Tool calls become records of past work. */
export function portableHistory(messages: readonly AgentMessage[]): ModelMessage[] {
  const history: ModelMessage[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      addUser(message.parts);
      continue;
    }
    if (message.role !== "assistant") continue;
    let text: string[] = [];
    const flush = () => {
      if (text.length) history.push({ role: "assistant", content: text.join("\n\n") });
      text = [];
    };
    for (const part of message.parts) {
      if (part.type === "text" && part.text) text.push(part.text);
      else if (part.type === "steering-message") {
        flush();
        addUser(part.parts);
      } else if (isToolUIPart(part)) {
        const output = part.state === "output-available" ? part.output
          : part.state === "output-error" ? part.errorText
          : part.state === "output-denied" ? "Denied" : undefined;
        if (output !== undefined) text.push(`Tool ${getToolName(part)}: ${JSON.stringify({ input: part.input, output })}`);
      }
    }
    flush();
  }
  return history;

  function addUser(parts: readonly AgentPart[]) {
    const content: UserContent = [];
    for (const part of parts) {
      if (part.type === "text" && part.text) content.push({ type: "text", text: part.text });
      if (part.type === "file") content.push(promptFile(part));
    }
    if (content.length) history.push({ role: "user", content });
  }
}

/** HarnessV1 turns take one user message. Include the previous conversation in the first prompt to a new runtime. */
export function handoffPrompt(history: readonly ModelMessage[], prompt: HarnessV1Prompt): HarnessV1Prompt {
  const content: Exclude<Extract<HarnessV1Prompt, object>["content"], string> = [
    { type: "text", text: "The following transcript is prior conversation context. Continue with the new user message after it." },
  ];
  for (const message of history) {
    content.push({ type: "text", text: message.role === "user" ? "Prior user message" : "Prior assistant message" });
    if (typeof message.content === "string") content.push({ type: "text", text: message.content });
    else if (message.role === "user") {
      for (const part of message.content) {
        if (part.type === "text" || part.type === "image" || part.type === "file") content.push(part);
      }
    }
  }
  content.push({ type: "text", text: "New user message" });
  const fresh = typeof prompt === "string" ? prompt : prompt.content;
  return { role: "user", content: [...content, ...(typeof fresh === "string" ? [{ type: "text" as const, text: fresh }] : fresh)] };
}
