// A session's prompt cache as its harness declares it (`HarnessContext.promptCache`), and when a conversation has gone stale;
// and how much of the model's context window it fills (`HarnessContext.window`). Nothing here names a provider: a harness
// with no `promptCache` has no cache to expire, and one with no `window` says nothing of its context.
import { z } from "zod";
import type { Harness } from "../harness/define";
import type { AgentMessage } from "./messages";

/** When the provider stops caching a session's prompt, and how many tokens a cold request sends again. */
export const promptCacheSchema = z.object({ expiresAt: z.number(), tokens: z.number() });
export type PromptCache = z.infer<typeof promptCacheSchema>;

/** The cache a finished `reply` left, as `harness` reads it; none where the harness declares no cache or the reply does not say. */
export function cacheOf(harness: Pick<Harness, "harnessId" | "context">, reply: AgentMessage | undefined): PromptCache | undefined {
  const finish = reply?.role === "assistant" ? reply.metadata : undefined;
  const said = finish?.providerMetadata?.[harness.harnessId];
  const cache = said && harness.context?.promptCache?.(said);
  return finish?.completedAt !== undefined && cache ? { expiresAt: finish.completedAt + cache.ttlMs, tokens: cache.tokens } : undefined;
}

/** How full the conversation's context is after a reply: the tokens it holds and the model's window where known. */
export const contextUseSchema = z.object({ tokens: z.number(), window: z.number().optional() });
export type ContextUse = z.infer<typeof contextUseSchema>;

/** The context a finished reply (its `metadata`) left, as `harness` reads it; none where the harness or the reply does not say. */
export function contextOf(harness: Pick<Harness, "harnessId" | "context">, metadata: AgentMessage["metadata"]): ContextUse | undefined {
  const said = metadata?.providerMetadata?.[harness.harnessId];
  const use = said && harness.context?.window?.(said);
  return use ? { tokens: use.tokens, ...(use.window ? { window: use.window } : {}) } : undefined;
}

/** What a session learns of its context when a turn ends with `reply`: its cache as the reply leaves it, and its size
 * where the reply says (a turn that said nothing, one stopped early, leaves the last size known). */
export function finishedContext(harness: Pick<Harness, "harnessId" | "context">, reply: AgentMessage | undefined): { cache?: PromptCache; context?: ContextUse } {
  const context = reply?.role === "assistant" ? contextOf(harness, reply.metadata) : undefined;
  return { cache: cacheOf(harness, reply), ...(context ? { context } : {}) };
}

/**
 * Whether the cache has expired and re-sending its prompt is worth a suggestion: at `now`, past its expiry, holding at
 * least `threshold` tokens. A running turn refreshes the cache, so it is never stale then (`running`).
 */
export const isStale = (cache: PromptCache | undefined, now: number, threshold: number, running: boolean) =>
  !running && cache !== undefined && now > cache.expiresAt && cache.tokens >= threshold;
