// Sharing a session's transcript as Markdown: through the
// system's share sheet where there is one (iOS, Android, macOS and browsers
// with `navigator.share`: nsh-extra's `Share`), else onto the clipboard
// (Windows, Linux, a terminal).
import type { DynamicToolUIPart, ToolUIPart } from "ai";
import { Clipboard, type ViewRef } from "nsh";
import { Share } from "nsh-extra";
import type { Host, SessionInfo } from "../host";
import { type AgentMessage, type AgentTools, parentOf } from "../host/messages";
import { notify } from "../ui/toast";

/** Shows the share sheet for `text` (pointing at `anchor` where it is a popover), or copies it where there is none. */
export async function share(title: string, text: string, anchor?: ViewRef) {
  if (await Share.available().catch(() => false)) {
    await Share.show({ title, text, anchor });
    return;
  }
  await Clipboard.writeText(text);
  notify("Copied to the clipboard");
}

/** Shares `session`'s transcript, as far as this device has it. */
export async function shareSession(host: Host, session: SessionInfo, anchor?: ViewRef) {
  const { messages } = host.chat(session.id);
  if (!messages.length) return notify("Nothing to share yet", { tone: "error" });
  await share(session.title, transcript(session.title, messages), anchor);
}

/** A session as Markdown: the prompts, the agent's answers, and a line for each tool call. */
export function transcript(title: string, messages: AgentMessage[]) {
  const blocks = [`# ${title}`];
  for (const message of messages) {
    const lines: string[] = [];
    // A subagent's steps are its own; its call's line stands for them.
    for (const part of message.parts.filter((each) => !parentOf(each))) {
      if (part.type === "text" && part.text.trim()) lines.push(part.text.trim());
      else if (part.type === "file") lines.push(`*[${part.filename ?? "image"}]*`);
      else if (part.type === "data-file-change") lines.push(`- ${part.data.event === "delete" ? "deleted" : part.data.event === "create" ? "created" : "changed"} \`${part.data.path}\``);
      else if (part.type === "dynamic-tool" || part.type.startsWith("tool-")) lines.push(`- ${toolLine(part as ToolUIPart<AgentTools> | DynamicToolUIPart)}`);
    }
    if (!lines.length) continue;
    blocks.push(message.role === "user" ? `**You:** ${lines.join("\n\n")}` : lines.join("\n\n"));
  }
  return blocks.join("\n\n");
}

/** A tool call in a line: its name and what it was given (a command, a path, a query). */
function toolLine(part: ToolUIPart<AgentTools> | DynamicToolUIPart) {
  const name = part.type === "dynamic-tool" ? part.toolName : part.type.slice("tool-".length);
  const input = (part.input ?? {}) as Record<string, unknown>;
  const detail = ["command", "file_path", "path", "pattern", "query", "url", "description"].map((key) => input[key]).find((value) => typeof value === "string");
  return detail ? `${name}: \`${String(detail).split("\n")[0]}\`` : name;
}
