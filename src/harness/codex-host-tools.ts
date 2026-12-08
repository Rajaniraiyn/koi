import type { HarnessV1ToolSpec } from "@ai-sdk/harness";
import { convertInlineFileDataToUint8Array, convertUint8ArrayToBase64, type ToolResultOutput } from "@ai-sdk/provider-utils";
import { z } from "zod";
import type { DynamicToolCallParams, DynamicToolCallResult, DynamicToolFunctionSpec } from "./codex-protocol/v2";
import type { Server } from "./codex-server";
import type { Emit, PromptControl } from "./define";
import type { ServerRequest } from "./codex-protocol";

// TODO(t3-parity): tool annotations (title, read-only, destructive, idempotent, open-world hints) are not sent: Codex's dynamic tool spec has only name, description, input schema and `deferLoading`; reconsider if Codex adds annotations.
export function codexToolSpec(tool: HarnessV1ToolSpec): DynamicToolFunctionSpec & { type: "function" } {
  return { type: "function", name: tool.name, description: tool.description ?? "", inputSchema: z.json().parse(tool.inputSchema ?? { type: "object" }) };
}

const text = (text: string, success: boolean): DynamicToolCallResult => ({ success, contentItems: [{ type: "inputText", text }] });

function replyFor(call: DynamicToolCallParams, output: unknown, formatted: ToolResultOutput | undefined, success: boolean): DynamicToolCallResult {
  switch (formatted?.type) {
    case "execution-denied": return text(formatted.reason ?? "The tool was denied.", false);
    case "text": case "error-text": return text(formatted.value, success);
    case "content":
      return { success, contentItems: formatted.value.map((part) => {
        if (part.type === "text") return { type: "inputText", text: part.text };
        if (part.type === "file" && /^(image|audio)\//.test(part.mediaType) && part.data.type === "data") {
          const url = `data:${part.mediaType};base64,${convertUint8ArrayToBase64(convertInlineFileDataToUint8Array(part.data))}`;
          return part.mediaType.startsWith("image/") ? { type: "inputImage", imageUrl: url } : { type: "inputAudio", audioUrl: url };
        }
        throw new Error("The Codex adapter cannot deliver this tool result content.");
      }) };
    default: {
      const value = z.json().parse(formatted && "value" in formatted ? formatted.value : output);
      return call.supportedResultFormat === "structuredContent"
        ? { structuredContent: value, success }
        : text(typeof value === "string" ? value : JSON.stringify(value), success);
    }
  }
}

/** Pending native RPC requests, scoped to a single turn. Repeated delivery reuses the first result. */
export function codexHostTools(registered: readonly string[], active: ReadonlySet<string>, emit: Emit) {
  type Request = Extract<ServerRequest, { method: "item/tool/call" }>;
  type Call = { params: DynamicToolCallParams; ids: Set<Request["id"]>; reply?: DynamicToolCallResult };
  const calls = new Map<string, Call>();
  let closed = false;
  const owns = (namespace: string | null | undefined, name: string) => !namespace && registered.includes(name);
  function reply(codex: Server, call: Call, result: DynamicToolCallResult) {
    call.reply = result;
    for (const id of call.ids) codex.respond(id, result);
    call.ids.clear();
  }
  return {
    owns,
    request(codex: Server, { id, params }: Request) {
      if (closed || params.namespace || !active.has(params.tool)) return codex.reject(id, "This tool is unavailable.");
      const existing = calls.get(params.callId);
      if (existing) {
        if (existing.params.tool !== params.tool || existing.params.turnId !== params.turnId) return codex.reject(id, "Tool call id already used.");
        if (existing.reply) codex.respond(id, existing.reply);
        else existing.ids.add(id);
        return;
      }
      calls.set(params.callId, { params, ids: new Set([id]) });
      emit({ type: "tool-call", toolCallId: params.callId, toolName: params.tool, input: JSON.stringify(params.arguments), dynamic: true, providerExecuted: false });
    },
    async submit(codex: Server, { toolCallId, output, isError, toolResult }: Parameters<PromptControl["submitToolResult"]>[0]) {
      const call = calls.get(toolCallId);
      if (!call || closed || call.reply) return;
      try {
        reply(codex, call, replyFor(call.params, output, toolResult?.output, !isError));
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not encode the tool result.";
        reply(codex, call, text(message, false));
        emit({ type: "tool-result", toolCallId, toolName: call.params.tool, result: message, isError: true });
      }
    },
    close(codex: Server) {
      closed = true;
      for (const call of calls.values()) if (!call.reply) reply(codex, call, text("The turn ended.", false));
      calls.clear();
    },
  };
}
