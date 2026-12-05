// The chat's message type: the AI SDK's `UIMessage`, typed with every agent's
// tools (so the UI renders each `tool-<name>` part with its native input and
// output), its metadata and its data parts. The schemas check what a mirror
// receives from the network.
import type { InferUIDataParts, InferUITools, UIMessage, UIMessageChunk } from "ai";
import { z } from "zod";
import type { claudeCodeTools } from "../harness/claude-code";
import type { codexTools } from "../harness/codex";

/** Two tool sets as one: a name both declare (a common tool) takes either's types. */
type Union<A, B> = { [K in keyof A | keyof B]: (K extends keyof A ? A[K] : never) | (K extends keyof B ? B[K] : never) };

export type AgentTools = Union<InferUITools<typeof claudeCodeTools>, InferUITools<typeof codexTools>>;

export const metadataSchema = z.object({
  /** A prompt's: when the host took it (ms since the epoch, the host's clock), its turn's start, which every view counts from. */
  createdAt: z.number().optional(),
  /** A reply's: the model and permission mode its turn ran with (no model: the agent's default). */
  model: z.string().optional(),
  permissionMode: z.string().optional(),
  /** A reply's: the tokens its turn used, as the agent reports them. */
  usage: z.object({ inputTokens: z.number().optional(), outputTokens: z.number().optional() }).optional(),
});

export const dataSchemas = {
  "file-change": z.object({ event: z.enum(["create", "modify", "delete"]), path: z.string() }),
  /** A message sent mid-turn that the agent has not taken in yet: once it has, a `steering-message` part with its id follows. */
  steer: z.object({ text: z.string() }),
};

export type AgentMetadata = z.infer<typeof metadataSchema>;
export type AgentData = InferUIDataParts<typeof dataSchemas>;
export type AgentMessage = UIMessage<AgentMetadata, AgentData, AgentTools>;
export type AgentChunk = UIMessageChunk<AgentMetadata, AgentData>;
export type AgentPart = AgentMessage["parts"][number];
