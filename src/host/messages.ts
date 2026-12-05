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

const count = z.number().optional();

/** A turn's tokens, in the AI SDK's `LanguageModelUsage` shape (what the agent does not report is left out). */
export const usageSchema = z.object({
  inputTokens: count,
  inputTokenDetails: z.object({ noCacheTokens: count, cacheReadTokens: count, cacheWriteTokens: count }).optional(),
  outputTokens: count,
  outputTokenDetails: z.object({ textTokens: count, reasoningTokens: count }).optional(),
  totalTokens: count,
});

/**
 * What each harness adds to a turn's `finish` (its `harnessMetadata`, the AI SDK's `providerMetadata` for harnesses),
 * keyed by agent, as the adapters report it (`ClaudeCodeFinishMetadata`, `CodexFinishMetadata`).
 */
export const providerMetadataSchema = z.object({
  "claude-code": z.object({ sessionId: z.string(), costUsd: z.number(), durationMs: z.number(), numTurns: z.number() }).partial().optional(),
  codex: z.object({ threadId: z.string(), turnId: z.string() }).partial().optional(),
});

export const metadataSchema = z.object({
  /** A prompt's: when the host took it (ms since the epoch, the host's clock), its turn's start, which every view counts from. */
  createdAt: z.number().optional(),
  /** A reply's: the model its turn ran with (the one chosen, else the one the agent reported), and its permission mode. */
  model: z.string().optional(),
  permissionMode: z.string().optional(),
  /** A finished reply's: the tokens its turn used, as the agent reports them. */
  usage: usageSchema.optional(),
  /** A finished reply's: what its turn cost in US dollars, where the agent says (Claude Code). */
  costUsd: z.number().optional(),
  /** A finished reply's: how long its turn took, from its prompt to its end (ms), approvals included. */
  durationMs: z.number().optional(),
  /** A finished reply's: what its harness reported beyond the usage. */
  providerMetadata: providerMetadataSchema.optional(),
});

export const dataSchemas = {
  "file-change": z.object({ event: z.enum(["create", "modify", "delete"]), path: z.string() }),
  /** A message sent mid-turn that the agent has not taken in yet: once it has, a `steering-message` part with its id follows. */
  steer: z.object({ text: z.string() }),
};

export type AgentMetadata = z.infer<typeof metadataSchema>;
export type AgentUsage = z.infer<typeof usageSchema>;
export type AgentData = InferUIDataParts<typeof dataSchemas>;
export type AgentMessage = UIMessage<AgentMetadata, AgentData, AgentTools>;
export type AgentChunk = UIMessageChunk<AgentMetadata, AgentData>;
export type AgentPart = AgentMessage["parts"][number];
