// Shares a session's transcript as Markdown: through the system share sheet where there is one,
// else onto the clipboard. The sheet is a popover on macOS and iPad, pointing at the caller's
// anchor, the session header or its workspace's dock. On the desktops it also saves as a Markdown file (Export).
import { type DynamicToolUIPart, getToolName, isToolUIPart, type ToolUIPart } from "ai";
import { cleanup, Clipboard, type ViewRef } from "nsh";
import { homedir } from "os";
import { Share } from "nsh-extra";
import type { Host, SessionInfo } from "../host";
import { type AgentMessage, type AgentTools, parentOf } from "../host/messages";
import { messageOf } from "../lib/errors";
import { nameOf } from "../lib/path";
import { cells } from "../lib/traits";
import { LocalFiles } from "../native/files";
import { local } from "./machines";
import { notify } from "../ui/toast";

const fileVerb = { create: "created", modify: "changed", delete: "deleted" } as const;

const anchors: { header?: ViewRef; workspace?: ViewRef } = {};

/** Registers a fallback view for the lifetime of its owning component. */
export function shareAnchor(place: keyof typeof anchors = "header") {
  let mine: ViewRef | undefined;
  cleanup(() => {
    if (anchors[place] === mine) delete anchors[place];
  });
  return (ref: ViewRef) => {
    mine = ref;
    anchors[place] = ref;
  };
}

async function share(title: string, text: string, candidates: readonly (ViewRef | undefined)[]) {
  if (await Share.available().catch(() => false)) {
    let anchor: ViewRef | undefined;
    for (const candidate of candidates) {
      if (!candidate) continue;
      const frame = await candidate.measure().catch(() => null);
      if (frame && frame.bounds.size.width > 0 && frame.bounds.size.height > 0) {
        anchor = candidate;
        break;
      }
    }
    await Share.show({ title, text, anchor });
    return;
  }
  await Clipboard.writeText(text);
  notify("Copied to the clipboard");
}

/** The whole session as Markdown, its older pages read without retaining their message objects; none while it is empty. */
async function wholeTranscript(host: Host, session: SessionInfo) {
  const release = host.retainChat?.(session.id);
  try {
    let { messages } = host.chat(session.id);
    let before = host.historyBefore?.(session.id);
    if (!messages.length && host.history) ({ messages, before } = await host.history(session.id));
    if (!messages.length) return undefined;
    const pages = [transcriptBlocks(messages)];
    while (before !== undefined && host.history) {
      const page = await host.history(session.id, before);
      pages.push(transcriptBlocks(page.messages));
      before = page.before;
    }
    return [`# ${session.title}`, ...pages.reverse().flat()].join("\n\n");
  } finally {
    release?.();
  }
}

export async function shareSession(host: Host, session: SessionInfo, anchor?: ViewRef) {
  // Capture the originating views before paging. Another workspace can be showing when the export finishes.
  const candidates = [anchor, anchors.header, anchors.workspace];
  try {
    const text = await wholeTranscript(host, session);
    if (text === undefined) return notify("Nothing to share yet", { tone: "error" });
    await share(session.title, text, candidates);
  } catch (error) {
    notify(messageOf(error), { tone: "error" });
  }
}

/** Whether a transcript can be saved as a file here: where the system has a save dialog (the desktops, not a terminal). */
export const canExport = () => !cells && LocalFiles.canPickFolder();

/** Saves the session as a Markdown file where the user chooses in the system's save dialog, starting in its workspace
 * when that is on this machine. */
export async function exportSession(host: Host, session: SessionInfo) {
  try {
    const text = await wholeTranscript(host, session);
    if (text === undefined) return notify("Nothing to export yet", { tone: "error" });
    // A title may hold what no file name can.
    const name = `${session.title.replace(/[\\/:*?"<>|\n]+/g, " ").trim() || "Session"}.md`;
    const saved = await LocalFiles.saveText("Export transcript", name, "Markdown", "md", host === local ? session.workspace : homedir(), text);
    if (saved) notify(`Saved ${nameOf(saved)}`);
  } catch (error) {
    notify(messageOf(error), { tone: "error" });
  }
}

/** A session as Markdown: the prompts, the agent's answers, and a line for each tool call. */
export function transcript(title: string, messages: AgentMessage[]) {
  return [`# ${title}`, ...transcriptBlocks(messages)].join("\n\n");
}

function transcriptBlocks(messages: AgentMessage[]) {
  const blocks: string[] = [];
  for (const message of messages) {
    const lines: string[] = [];
    // A subagent's steps are its own; its call's line stands for them.
    for (const part of message.parts.filter((each) => !parentOf(each))) {
      if (part.type === "text" && part.text.trim()) lines.push(part.text.trim());
      else if (part.type === "file") lines.push(`*[${part.filename ?? "image"}]*`);
      else if (part.type === "data-file-change") lines.push(`- ${fileVerb[part.data.event]} \`${part.data.path}\``);
      else if (isToolUIPart(part)) lines.push(`- ${toolLine(part)}`);
    }
    if (!lines.length) continue;
    blocks.push(message.role === "user" ? `**You:** ${lines.join("\n\n")}` : lines.join("\n\n"));
  }
  return blocks;
}

/** A tool call in a line: its name and what it was given (a command, a path, a query). */
function toolLine(part: ToolUIPart<AgentTools> | DynamicToolUIPart) {
  const name = getToolName(part);
  const input = new Map(part.input && typeof part.input === "object" ? Object.entries(part.input) : []);
  const detail = ["command", "file_path", "path", "pattern", "query", "url", "description"].map((key) => input.get(key)).find((value) => typeof value === "string");
  return detail ? `${name}: \`${detail.split("\n")[0]}\`` : name;
}
