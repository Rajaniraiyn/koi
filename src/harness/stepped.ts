// A harness for test apps whose one turn streams a piece of a reply per call of `chunk()`, and ends on `finish()`: never a
// real agent. The budget previews (`hot-path.preview.tsx`, `chunk-budget.preview.tsx`) count what each piece costs the app.
import { deferred } from "../lib/deferred";
import { claudePermissionModes } from "./claude-code";
import { claudeCodeTools } from "./claude-tools";
import { defineHarness, type Emit, finishTurn, noHostTools, startTurn } from "./define";

export function steppedHarness() {
  let emit: Emit | undefined;
  let pieces = 0;
  let end = () => {};
  const harness = defineHarness("stepped", (start) => ({
    async promptTurn(options) {
      emit = options.emit;
      startTurn(options, "stepped");
      emit({ type: "text-start", id: "t" });
      const { promise: done, resolve } = deferred<void>();
      end = () => {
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
  return {
    harness,
    /** One piece of Markdown, as a long reply streams it: words, now and then a paragraph or a list item. */
    chunk() {
      const n = pieces++;
      emit?.({ type: "text-delta", id: "t", delta: n % 15 === 0 ? `\n\n- item ${n} ` : `word${n} and more ` });
    },
    finish: () => end(),
  };
}
