// The result bridge for the host's tools in a runtime that serves them over MCP (Claude Code's in-process server, an ACP
// agent's loopback endpoint): a call from the agent goes to the turn open at the time as a `tool-call` the host runs
// (so its approval path and result format are the host's, the same as for Codex's dynamic tools), and waits for the
// host's `submit`, or for that turn to end.
import { convertInlineFileDataToUint8Array, convertUint8ArrayToBase64, type ToolResultOutput } from "@ai-sdk/provider-utils";
import { z } from "zod";
import type { AdapterTurn, PromptControl } from "./define";
import { deferred } from "../lib/deferred";

type ToolResult = Parameters<PromptControl["submitToolResult"]>[0];

/** An MCP `tools/call` result: the content the agent reads, and whether the call failed. */
export type CallResult = { isError: boolean; content: ({ type: "text"; text: string } | { type: "image" | "audio"; data: string; mimeType: string })[] };

const text = (text: string, isError: boolean): CallResult => ({ content: [{ type: "text", text }], isError });
const turnEnded = text("The turn ended.", true);

/** The host's result as MCP content: the formats Codex's host tools deliver (`codex-host-tools.ts`). */
function resultFor(output: unknown, formatted: ToolResultOutput | undefined, isError: boolean): CallResult {
  switch (formatted?.type) {
    case "execution-denied": return text(formatted.reason ?? "The tool was denied.", true);
    case "text": case "error-text": return text(formatted.value, isError);
    case "content":
      return { isError, content: formatted.value.map((part) => {
        if (part.type === "text") return { type: "text", text: part.text };
        if (part.type === "file" && /^(image|audio)\//.test(part.mediaType) && part.data.type === "data") {
          const data = convertUint8ArrayToBase64(convertInlineFileDataToUint8Array(part.data));
          return { type: part.mediaType.startsWith("image/") ? "image" : "audio", data, mimeType: part.mediaType };
        }
        throw new Error("This runtime cannot deliver this tool result content.");
      }) };
    default: {
      const value = z.json().parse(formatted && "value" in formatted ? formatted.value : output);
      return text(typeof value === "string" ? value : JSON.stringify(value), isError);
    }
  }
}

/** The bridge for the turn `current` names: `call` hands a tool call to it, `submit` is the host's answer. */
export function hostToolBridge(current: () => AdapterTurn | undefined) {
  const calls = new Map<string, { toolName: string; turn: AdapterTurn; settle: (result: CallResult) => void }>();

  function settle(toolCallId: string, result: CallResult) {
    calls.get(toolCallId)?.settle(result);
    calls.delete(toolCallId);
  }

  return {
    /** A call of tool `toolName` from the agent: the host runs it in the open turn; ends with the turn at the latest. */
    call(toolName: string, input: unknown): Promise<CallResult> {
      const turn = current();
      if (!turn || turn.ended) return Promise.resolve(turnEnded);
      const toolCallId = `koi-${crypto.randomUUID()}`;
      const { promise, resolve } = deferred<CallResult>();
      calls.set(toolCallId, { toolName, turn, settle: resolve });
      void turn.done.then(() => settle(toolCallId, turnEnded));
      turn.emit({ type: "tool-call", toolCallId, toolName, input: JSON.stringify(input), providerExecuted: false, dynamic: true });
      return promise;
    },
    /** The host's result for a call: it goes back to the agent (once; none once its turn ended). */
    async submit({ toolCallId, output, isError, toolResult }: ToolResult) {
      const pending = calls.get(toolCallId);
      if (!pending) return;
      try {
        settle(toolCallId, resultFor(output, toolResult?.output, isError ?? false));
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not encode the tool result.";
        settle(toolCallId, text(message, true));
        pending.turn.emit({ type: "tool-result", toolCallId, toolName: pending.toolName, result: message, isError: true });
      }
    },
  };
}
