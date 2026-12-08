// Long stored sessions for memory tests and previews: transcripts made from what real turns write (a long Markdown reply
// with code and file reads, a turn of every kind of tool call, a turn with subagents), repeated under ids of their own.
import { echoHarnesses, flood } from "../harness/echo";
import { sleep } from "../lib/sleep";
import { createHost } from ".";
import type { AgentMessage } from "./messages";
import type { SessionStorage } from "./session-store";

const until = async (check: () => boolean) => {
  while (!check()) await sleep(5);
};

/** One finished exchange (a prompt and its reply) per template, through the real pipeline. */
async function templates() {
  const harness = flood(240, 0, 40, 80);
  const host = createHost("templates", "templates", { ...echoHarnesses, "claude-code": { harness } });
  const made: AgentMessage[][] = [];
  for (const [agent, prompt] of [["claude-code", "flood"], ["codex", "/tools"], ["codex", "/agents"]] as const) {
    const id = await host.createSession("/work");
    await host.setAgent(id, agent);
    const chat = host.chat(id);
    await host.send(id, prompt);
    await until(() => chat.status === "ready" || chat.messages.some((message) => message.parts.some((part) => "state" in part && part.state === "approval-requested")));
    made.push(JSON.parse(JSON.stringify(chat.messages)));
  }
  return made;
}

/** Message pair `n` of a session, from template `n % templates.length`, under ids of its own. */
const pairAt = (made: AgentMessage[][], session: string, n: number): AgentMessage[] =>
  made[n % made.length].slice(0, 2).map((message) => ({
    ...message,
    id: `${session}:${n}:${message.id}`,
    parts: message.parts.map((part) => ("toolCallId" in part ? { ...part, toolCallId: `${part.toolCallId}:${session}:${n}` } : part)),
  }));

/** Stores sessions `ids`, each of `messages` messages, in `store`. */
export async function seedSessions(store: SessionStorage, ids: string[], messages: number) {
  const made = await templates();
  for (const id of ids) {
    const info = { id, agent: "claude-code" as const, workspace: "/work", updated: 1, title: `Session ${id}`, permissionMode: "default", status: "ready" as const, waiting: false, hasMessages: true, queue: [] };
    const transcript = Array.from({ length: messages / 2 }, (_, n) => pairAt(made, id, n)).flat();
    await store.save(info, undefined, undefined, undefined, []);
    for (let start = 0; start < transcript.length; start += 100) await store.save(info, undefined, undefined, undefined, transcript.slice(start, start + 100), start);
  }
}
