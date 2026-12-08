// Codex's tools as the UI sees them.
import type { ToolSet } from "ai";
import type { WebSearchItem } from "./codex-protocol";
import type { ThreadItem, TurnPlanUpdatedNotification } from "./codex-protocol/v2";
import { common, native, toolNamer } from "./tools";

export type Item<T extends ThreadItem["type"]> = Extract<ThreadItem, { type: T }>;
export type Command = Item<"commandExecution">;
export type FileChange = Item<"fileChange">;
export type Collab = Item<"collabAgentToolCall">;
type ImageView = Item<"imageView">;
type ImageGeneration = Item<"imageGeneration">;

/** Codex's tools as the UI sees them, typed by its generated protocol. */
export const codexTools = {
  bash: common<Pick<Command, "command"> & Partial<Pick<Command, "cwd" | "commandActions">>, { output: Command["aggregatedOutput"] } & Pick<Command, "exitCode" | "status">>()("bash", "shell", "bash"),
  webSearch: common<Pick<WebSearchItem, "query"> & Partial<Pick<WebSearchItem, "action">>, Pick<WebSearchItem, "action" | "results">>()("webSearch", "web_search", "readonly"),
  imageView: native<Pick<ImageView, "path">, Pick<ImageView, "path">>(),
  imageGeneration: native<{}, Pick<ImageGeneration, "savedPath" | "revisedPrompt" | "generationId"> & { fileId?: string }>(),
  fileChange: native<Pick<FileChange, "changes">, Pick<FileChange, "status">>(),
  update_plan: native<Pick<TurnPlanUpdatedNotification, "explanation" | "plan">, Pick<TurnPlanUpdatedNotification, "plan">>(),
  /** An agent it spawned (its `spawnAgent` collab tool, or a sub-agent's activity): the call its subagent's steps go under. */
  spawnAgent: native<Pick<Collab, "prompt" | "model" | "reasoningEffort"> & { agentPath?: string }, Pick<Collab, "status" | "receiverThreadIds">>(),
} as const satisfies ToolSet;
export const nameTool = toolNamer(codexTools);
