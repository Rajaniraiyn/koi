// A long synthetic session for budgets and windowing tests: turns of every kind a real transcript holds (words with code,
// calls with big outputs, subagent runs, nested agents, questions, wake dividers, images), generated deterministically.
// No agent runs; these are the messages one would hold.
import type { AgentMessage, AgentPart } from "../host/messages";

const pixel = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/** Roughly `bytes` of shell output. */
const output = (n: number, bytes: number) => Array.from({ length: Math.ceil(bytes / 40) }, (_, line) => `line ${line} of the output of call ${n}`).join("\n");

const code = (n: number) => ["```ts", `export function step${n}(input: number) {`, "  return input * 2 + " + n + ";", "}", "```"].join("\n");

function bash(id: string, n: number, bytes: number, nest?: string): AgentPart {
  return {
    type: "tool-bash", toolCallId: id, state: "output-available", input: { command: `echo ${n}` }, output: { stdout: output(n, bytes), stderr: "", interrupted: false },
    ...(nest ? { callProviderMetadata: { koi: { parentToolCallId: nest } } } : {}),
  };
}

function edit(id: string, path: string): AgentPart {
  return {
    type: "tool-edit", toolCallId: id, state: "output-available", input: { file_path: path, old_string: "a", new_string: "b\nc" },
    output: { filePath: path, oldString: "a", newString: "b\nc", originalFile: "a", structuredPatch: [], userModified: false, replaceAll: false },
  };
}

function agent(id: string, description: string, nested?: { parent?: string }): AgentPart[] {
  return [
    { type: "tool-Agent", toolCallId: id, state: "output-available", input: { description, prompt: `${description}.`, subagent_type: "general-purpose" }, output: { status: "async_launched", agentId: id, description, prompt: `${description}.`, outputFile: `/tmp/${id}.out` },
      ...(nested?.parent ? { callProviderMetadata: { koi: { parentToolCallId: nested.parent } } } : {}) },
    { type: "data-subagent", id, data: { status: "done", startedAt: 0, endedAt: 1000, description, prompt: `${description}.`, result: "Finished.", ...(nested?.parent ? { parentRunId: nested.parent } : {}) } },
  ];
}

const user = (id: string, text: string, files: AgentPart[] = []): AgentMessage => ({ id, role: "user", parts: [...files, { type: "text", text }] });
const reply = (id: string, ...parts: AgentPart[]): AgentMessage => ({ id, role: "assistant", parts });
const words = (n: number): AgentPart => ({ type: "text", text: `Here is what I found for item ${n}.\n\n- one\n- two\n\n${code(n)}\n\nThat should do it.`, state: "done" });

/** The messages of turn `n`: a prompt and a reply of a kind that cycles (words, calls, a subagent, nested agents, a question, a wake, an image). */
export function turnMessages(n: number): AgentMessage[] {
  const id = `m${n}`;
  switch (n % 8) {
    case 1:
      return [user(`${id}u`, `Run the checks, round ${n}`), reply(`${id}a`, bash(`${id}c1`, n, 20_000), bash(`${id}c2`, n, 2_000), edit(`${id}c3`, `/work/src/file${n}.ts`), words(n))];
    case 2:
      return [user(`${id}u`, `Review part ${n} in the background`), reply(`${id}a`, ...agent(`${id}r1`, `Review part ${n}`), bash(`${id}s1`, n, 4_000, `${id}r1`), words(n))];
    case 3:
      return [user(`${id}u`, `Split part ${n} between agents`), reply(`${id}a`, ...agent(`${id}r1`, `Lead ${n}`), ...agent(`${id}r2`, `Helper ${n}`, { parent: `${id}r1` }), bash(`${id}s1`, n, 3_000, `${id}r2`), words(n))];
    case 4:
      return [user(`${id}u`, `Ask me about ${n}`), reply(`${id}a`, {
        type: "data-question", id: `${id}q`,
        data: { status: "answered", questions: [{ id: "q", header: "Choice", question: `Which one for ${n}?`, options: [{ label: "A" }, { label: "B" }], multiSelect: false, allowCustom: false, required: true }], answers: { q: "A" } },
      }, words(n))];
    case 5:
      return [reply(`${id}a`, { type: "data-wake", data: { cause: "subagent", runs: [{ toolCallId: `${id}r1`, name: `Review part ${n}`, status: "done" }], at: 1000 } }, words(n))];
    case 6:
      return [user(`${id}u`, `Look at this screenshot ${n}`, [{ type: "file", mediaType: "image/gif", filename: `shot${n}.gif`, url: pixel }]), reply(`${id}a`, words(n))];
    default:
      return [user(`${id}u`, `Question ${n}`), reply(`${id}a`, words(n))];
  }
}

/** At least `count` messages, whole turns, oldest first. */
export function syntheticSession(count: number): AgentMessage[] {
  const messages: AgentMessage[] = [];
  for (let n = 0; messages.length < count; n++) messages.push(...turnMessages(n));
  return messages;
}
