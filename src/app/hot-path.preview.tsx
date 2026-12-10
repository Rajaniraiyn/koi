// Test app: the whole shell over a machine whose agent streams one piece of a reply per press of "Chunk" (never a real
// agent), to count what a streamed chunk and a keystroke cost the app: `hot-path.test.tsx` reads the core's work counts
// around each. "Start" opens a turn on the shown session; "Idle" is a press that changes nothing, the baseline.
import { mount, signal, View } from "nsh";
import { isAvailable as hasWindow, Window } from "nsh/desktop";
import { hiddenTitleBar } from "../ui/title-bar";
import { Button } from "../ui/button";
import { claudeCodeTools } from "../harness/claude-tools";
import { claudePermissionModes } from "../harness/claude-code";
import { defineHarness, type Emit, finishTurn, noHostTools, startTurn } from "../harness/define";
import { deferred } from "../lib/deferred";
import { previewHost } from "../preview";
import { openSession } from "./nav";
import { App } from "./shell";

let emit: Emit | undefined;
let pieces = 0;
let finish = () => {};

const stepped = defineHarness("stepped", (start) => ({
  async promptTurn(options) {
    emit = options.emit;
    startTurn(options, "stepped");
    emit({ type: "text-start", id: "t" });
    const { promise: done, resolve } = deferred<void>();
    finish = () => {
      emit?.({ type: "text-end", id: "t" });
      finishTurn(options.emit, { unified: "stop", raw: "stop" }, undefined, { "claude-code": { sessionId: start.sessionId } });
      emit = undefined;
      resolve();
    };
    return { done, submitToolApproval: async () => {}, submitUserMessage: async () => {}, submitToolResult: noHostTools };
  },
  state: () => ({}),
  close() {},
}), { builtinTools: { bash: claudeCodeTools.bash }, permissionModes: claudePermissionModes });

const host = previewHost({ harnesses: { "claude-code": { harness: stepped }, codex: { harness: stepped } } });
host.addWorkspace("/work");
const session = signal<string>();
void host.createSession("/work").then((id) => (session.set(id), openSession(host, id)));

/** One piece of Markdown, as a long reply streams it: words, now and then a paragraph or a list item. */
function chunk() {
  const n = pieces++;
  emit?.({ type: "text-delta", id: "t", delta: n % 15 === 0 ? `\n\n- item ${n} ` : `word${n} and more ` });
}

const Shell = () => (
  <View class="flex-1 bg-background">
    <View class="flex-row">
      <Button label="Start" onPress={() => void host.send(session() ?? "", "stream")} />
      <Button label="Chunk" onPress={chunk} />
      <Button label="Finish" onPress={() => finish()} />
      <Button label="Idle" onPress={() => {}} />
    </View>
    <App />
  </View>
);

mount(() =>
  hasWindow ? (
    <Window id="main" title="Koi" defaultSize={{ width: 1280, height: 860 }} titleBar={hiddenTitleBar()}>
      {Shell}
    </Window>
  ) : (
    <Shell />
  ),
);
