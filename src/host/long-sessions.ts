// Long stored sessions for memory tests and previews: transcripts made from what real turns write (a long Markdown reply
// with code and file reads, a turn of every kind of tool call, a turn with subagents), repeated under ids of their own.
import { echoHarnesses, flood } from "../harness/echo";
import { sleep } from "../lib/sleep";
import { createHost } from ".";
import { agent, bash, edit, reply, user, words } from "../conversation/synthetic";
import type { AgentMessage, AgentPart } from "./messages";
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

/** `turns` exchanges: a prompt and a reply with a tool call whose output is `output` characters; ids start with `prefix`. */
export function heavyTranscript(turns: number, output: number, prefix = ""): AgentMessage[] {
  const body = "line of tool output with some words in it\n".repeat(Math.ceil(output / 41)).slice(0, output);
  return Array.from({ length: turns }, (_, turn): AgentMessage[] => [
    { id: `${prefix}u${turn}`, role: "user", parts: [{ type: "text", text: `Prompt number ${turn}: please look at the files and run the checks.` }] },
    { id: `${prefix}a${turn}`, role: "assistant", parts: [
      { type: "text", text: `Reply ${turn}. `.repeat(40) },
      { type: "tool-bash", toolCallId: `${prefix}call-${turn}`, state: "output-available", input: { command: "ls -la" }, output: { stdout: body, stderr: "", interrupted: false } },
      { type: "text", text: `Done ${turn}.` },
    ] },
  ]).flat();
}

/** Stores sessions `ids` of `turns` heavy exchanges each (`heavyTranscript`). */
export async function seedHeavy(store: SessionStorage, ids: string[], turns: number, output = 8000) {
  for (const id of ids) {
    const info = { id, agent: "claude-code" as const, workspace: "/work", updated: 1, title: `Session ${id}`, permissionMode: "default", status: "ready" as const, waiting: false, hasMessages: true, queue: [] };
    const all = heavyTranscript(turns, output, `${id}:`);
    await store.save(info, undefined, undefined, undefined, []);
    for (let start = 0; start < all.length; start += 100) await store.save(info, undefined, undefined, undefined, all.slice(start, start + 100), start);
  }
}

/**
 * Stores sessions `ids` of `turns` busy turns each (`busySession`: many calls, big outputs, nested agents, pending asks).
 * The turns are made a few at a time as they are saved, so seeding 300 of them (some 120 MB of text) never holds more than
 * a few in the script's heap. Answers the bytes of the transcript as the script holds a message (JSON), per session.
 */
export async function seedBusy(store: SessionStorage, ids: string[], turns: number, options?: { tools?: number; big?: number }) {
  const { busyTurn } = await import("../conversation/synthetic");
  let bytes = 0;
  for (const id of ids) {
    const info = { id, agent: "claude-code" as const, workspace: "/work", updated: 1, title: `Session ${id}`, permissionMode: "default", status: "ready" as const, waiting: false, hasMessages: true, queue: [] };
    await store.save(info, undefined, undefined, undefined, []);
    bytes = 0;
    for (let first = 0; first < turns; first += 5) {
      const some = Array.from({ length: Math.min(5, turns - first) }, (_, at) => busyTurn(first + at, { ...options, pending: first + at === turns - 1 })).flat();
      const { sizes } = await store.save(info, undefined, undefined, undefined, some, first * 2);
      bytes += sizes.reduce((sum, size) => sum + size, 0);
    }
  }
  return bytes;
}

/** What a turn of `heavySession` holds. Every count is per turn. */
export type HeavyOptions = {
  /** Calls the main agent made, cycling through `kinds` (bash with `big` bytes of output now and then, edits). */
  tools?: number;
  kinds?: 1 | 2;
  big?: number;
  /** Subagent runs, in chains of `depth` (each started by the one before it), each with a call of its own. */
  agents?: number;
  depth?: number;
  /** The last turn also waits on an approval and a question, `pending` of each. */
  pending?: number;
  /** A wake divider and a compaction notice at the start of some turns. */
  system?: boolean;
};

/** One turn of the heaviest transcripts: a prompt, and a reply holding `tools` calls, `agents` runs in chains `depth` deep, and the rest of `HeavyOptions`. */
export function heavyTurn(n: number, { tools = 15, kinds = 2, big = 20_000, agents = 3, depth = 3, pending = 0, system = true }: HeavyOptions = {}): AgentMessage[] {
  const id = `h${n}`;
  const parts: AgentPart[] = [];
  for (let call = 0; call < tools; call++) parts.push(kinds === 2 && call % 3 === 1 ? edit(`${id}c${call}`, `/work/src/file${call}.ts`) : bash(`${id}c${call}`, n, call % 5 === 0 ? big : 2_000));
  for (let run = 0; run < agents; run++) {
    const parent = run % depth === 0 ? undefined : `${id}r${run - 1}`;
    parts.push(...agent(`${id}r${run}`, `Agent ${run} of ${n}`, { parent }), bash(`${id}s${run}`, n, 2_000, `${id}r${run}`));
  }
  parts.push(words(n));
  if (system && n % 7 === 0) parts.unshift({ type: "data-wake", data: { cause: "subagent", runs: [{ toolCallId: `${id}r0`, name: `Agent 0 of ${n}`, status: "done" }], at: 1000 } });
  if (system && n % 11 === 0) parts.unshift({ type: "data-wake", data: { cause: "compaction", runs: [], at: 1000 } });
  for (let ask = 0; ask < pending; ask++) {
    parts.push({ type: "tool-bash", toolCallId: `${id}ask${ask}`, state: "approval-requested", input: { command: "rm -rf build" }, approval: { id: `${id}ap${ask}` } } as AgentPart);
    parts.push({ type: "data-question", id: `${id}q${ask}`, data: { status: "pending", questions: [{ id: "q", header: "Choice", question: `Which one for ${n}?`, options: [{ label: "A" }, { label: "B" }], multiSelect: false, allowCustom: false, required: true }] } } as AgentPart);
  }
  return [user(`${id}u`, `Fix the failing checks, round ${n}.`), reply(`${id}a`, ...parts)];
}

/** `turns` heavy turns, oldest first; `pending` asks wait in the last. */
export const heavySession = (turns: number, options: HeavyOptions = {}): AgentMessage[] =>
  Array.from({ length: turns }, (_, n) => heavyTurn(n, { ...options, pending: n === turns - 1 ? options.pending : 0 })).flat();

/** Stores sessions `ids` of `turns` heavy turns each (`heavySession`). */
export async function seedHeavySession(store: SessionStorage, ids: string[], turns: number, options?: HeavyOptions) {
  for (const id of ids) {
    const info = { id, agent: "claude-code" as const, workspace: "/work", updated: 1, title: `Session ${id}`, permissionMode: "default", status: "ready" as const, waiting: false, hasMessages: true, queue: [] };
    const all = heavySession(turns, options);
    await store.save(info, undefined, undefined, undefined, []);
    for (let start = 0; start < all.length; start += 20) await store.save(info, undefined, undefined, undefined, all.slice(start, start + 20), start);
  }
}
