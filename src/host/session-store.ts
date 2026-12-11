import { SessionStore, type PromptSummary, type ReportedUsage, type SearchHit as NativeHit, type SessionDigest as NativeDigest, type StoredSession, type UsageTotals as NativeUsageTotals } from "koi-store";
import { isDataUIPart, safeValidateUIMessages } from "ai";
import { signal } from "nsh";
import { z } from "zod";
import type { HarnessV1StartOptions } from "@ai-sdk/harness";
import { isAgent } from "./agents";
import { effortSchema, optionsSchema, type HarnessOptions } from "../harness/settings";
import { parseJson } from "../lib/json";
import { dataSchemas, isToolPart, metadataSchema, parentOf, type AgentMessage, type AgentPart } from "./messages";
import { stepsOf } from "./steps";
import { checkAttachments, type Attachment } from "./attachments";
import type { QueuedPrompt, SessionInfo } from "./sessions";
import { contextUseSchema, promptCacheSchema } from "./context";

export type NativeResume = NonNullable<HarnessV1StartOptions["resumeFrom"]>;
/** `start`: the place in the session of the page's first message. `live`: a turn runs, so the last message may still grow. */
export type HistoryPage = { messages: AgentMessage[]; before?: number; start?: number; live?: true };
export type { PromptSummary };
/** What a session list shows of a transcript, written by the store with every save (`koi-store`'s `SessionDigest`): no list parses a message. */
export type SessionDigest = NativeDigest;
/** A match of a transcript search: the message and part it is in, who wrote it, and a line of context with the matched words at `ranges` (UTF-16 offsets into `snippet`). */
export type SearchHit = Omit<NativeHit, "role"> & { role: "user" | "assistant" };
/** `next`: pass it back as `cursor` to read the matches after these. */
export type SearchPage = { hits: SearchHit[]; next?: string };
export type SearchOptions = { limit?: number; cursor?: string; relevance?: boolean };
export type PromptPage = { rows: PromptSummary[]; before?: number };
/** A prompt as the conversation's rail lists it: where it sits in the transcript, a short preview, when it was sent. */
export type PromptEntry = { ordinal: number; id: string; preview: string; created?: number };
export type UsageTotals = { [Key in keyof NativeUsageTotals]: Exclude<NativeUsageTotals[Key], null> };
export type UsageModel = UsageTotals & { harness?: string; model?: string };
export type UsageReport = { total: UsageTotals; models: UsageModel[]; modelsTruncated: boolean };
export type UsageFilter = { fromDay: number; toDay: number; harness?: string; model?: string };
export type UsageOverview = UsageReport & { days: { day: number; total: UsageTotals }[] };

const previewLength = 240;

/** Bounded even for a prompt pasted from a large file. */
function promptPreview(message: AgentMessage) {
  if (message.role !== "user") return undefined;
  let preview = "";
  let length = 0;
  const append = (text: string) => {
    for (const char of text) {
      if (length === previewLength) return;
      preview += char;
      length++;
    }
  };
  for (const part of message.parts) {
    if (part.type !== "text" || parentOf(part) !== undefined) continue;
    if (length) append("\n\n");
    append(length ? part.text : part.text.trimStart());
    if (length === previewLength) break;
  }
  return preview.trimEnd();
}

function reportedUsage(message: AgentMessage): ReportedUsage | undefined {
  if (message.role !== "assistant" || !message.metadata) return;
  const { harness, model, reportedModel, requestedModel, usage, costUsd, completedAt } = message.metadata;
  const inputTokens = usage?.inputTokens;
  const outputTokens = usage?.outputTokens;
  const totalTokens = usage?.totalTokens ?? (inputTokens !== undefined || outputTokens !== undefined ? (inputTokens ?? 0) + (outputTokens ?? 0) : undefined);
  const cacheReadTokens = usage?.inputTokenDetails?.cacheReadTokens;
  const cacheWriteTokens = usage?.inputTokenDetails?.cacheWriteTokens;
  const reasoningTokens = usage?.outputTokenDetails?.reasoningTokens;
  if ([totalTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens, costUsd].every((value) => value === undefined)) return;
  return { harness, model: reportedModel ?? model ?? requestedModel, completedAt, inputTokens, outputTokens,
    totalTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens, costUsd };
}

function usageTotals(counts: NativeUsageTotals): UsageTotals {
  return {
    messages: counts.messages,
    inputTokens: counts.inputTokens ?? undefined,
    outputTokens: counts.outputTokens ?? undefined,
    totalTokens: counts.totalTokens ?? undefined,
    cacheReadTokens: counts.cacheReadTokens ?? undefined,
    cacheWriteTokens: counts.cacheWriteTokens ?? undefined,
    reasoningTokens: counts.reasoningTokens ?? undefined,
    costUsd: counts.costUsd ?? undefined,
  };
}

function usageReport({ total, models, modelsTruncated }: Awaited<ReturnType<SessionStore["usage"]>>): UsageReport {
  return {
    total: usageTotals(total),
    models: models.map(({ total: counts, harness, model }) => ({ ...usageTotals(counts), harness: harness ?? undefined, model: model ?? undefined })),
    modelsTruncated,
  };
}

const descriptor = z.object({
  version: z.literal(1),
  agent: z.custom<SessionInfo["agent"]>((value) => typeof value === "string" && isAgent(value)),
  title: z.string(),
  status: z.enum(["ready", "submitted", "streaming", "error"]),
  hasMessages: z.boolean().optional(),
  cache: promptCacheSchema.optional(),
  context: contextUseSchema.optional(),
  model: z.string().optional(),
  effort: effortSchema.optional(),
  permissionMode: z.string(),
  resume: z.object({ type: z.literal("resume-session"), specificationVersion: z.literal("harness-v1"), harnessId: z.string(), data: z.json() }).optional(),
  overrides: optionsSchema.optional(),
  error: z.string().optional(),
  archived: z.number().optional(),
});

function readSession({ id, workspace, updated, payload, digest }: StoredSession) {
  const decoded = descriptor.safeParse(parseJson(payload));
  if (!decoded.success) return;
  const { data } = decoded;
  const interrupted = data.status === "submitted" || data.status === "streaming";
  const status = interrupted ? "error" : data.status;
  return {
    info: { id, workspace, updated, agent: data.agent, title: data.title, status, hasMessages: data.hasMessages, cache: data.cache, context: data.context, model: data.model, effort: data.effort,
      permissionMode: data.permissionMode, archived: data.archived, digest: digest ?? undefined, waiting: false, queue: [] } satisfies SessionInfo,
    resume: data.resume,
    overrides: data.overrides,
    error: interrupted ? "The host stopped while this turn was running." : data.error,
  };
}

function sessionRow(info: SessionInfo, resume?: NativeResume, overrides?: HarnessOptions, error?: string): StoredSession {
  const { id, workspace, updated, agent, title, status, hasMessages, cache, context, model, effort, permissionMode, archived } = info;
  const payload = JSON.stringify({ version: 1, agent, title, status, hasMessages, cache, context, model, effort, permissionMode, archived, resume, overrides, error });
  return { id, workspace, updated, payload };
}

function messageUpdate(message: AgentMessage, ordinal: number) {
  return { ordinal, id: message.id, payload: JSON.stringify(message), promptPreview: promptPreview(message), usage: reportedUsage(message) };
}

const storedMetadata = metadataSchema.optional();

/** A page's calls that hold only a preview (`ToolBody`) learn where their whole output is: the store knows its size, the page knows the place. */
function placeBodies(message: AgentMessage) {
  message.parts.forEach((part, index) => {
    if (isToolPart(part) && part.body) part.body = { bytes: part.body.bytes, message: message.id, part: index };
  });
}

function validStoredData(part: AgentPart) {
  if (!isDataUIPart(part)) return true;
  const name = part.type.slice(5) as keyof typeof dataSchemas;
  return !Object.hasOwn(dataSchemas, name) || dataSchemas[name].safeParse(part.data).success;
}

const attachmentArray = z.array(z.object({ mediaType: z.string(), data: z.string(), name: z.string().optional() }));

let database: SessionStore | undefined;

export function availableSessionStore(scope: string) {
  return SessionStore.available() ? sessionStore(scope) : undefined;
}

export function sessionStore(scope: string, store = database ??= new SessionStore()) {
  return {
    async list() {
      const sessions: NonNullable<ReturnType<typeof readSession>>[] = [];
      let cursor: { updated: number; id: string } | undefined;
      do {
        const { rows, hasMore } = await store.list(scope, cursor, 128);
        for (const row of rows) {
          const session = readSession(row);
          if (session) sessions.push(session);
          else console.warn("Could not read stored session:", row.id);
        }
        cursor = hasMore ? rows.at(-1) : undefined;
      } while (cursor);
      return sessions;
    },
    async page(id: string, before?: number) {
      const { rows, hasMore } = await store.messages(scope, id, before, 48);
      const start = rows.at(-1)?.ordinal ?? 0;
      if (!rows.length) return { start, messages: [], sizes: [], before: undefined };
      const messages = rows.reverse().map(({ payload }) => parseJson(payload));
      // Validate the SDK shape while keeping the original provider fields and tool payloads.
      const checked = await safeValidateUIMessages<AgentMessage>({ messages, metadataSchema: storedMetadata });
      const malformed = () => new Error(`Stored transcript page at message ${start} is malformed.`);
      if (!checked.success) throw malformed();
      for (const [index, { id, parts }] of checked.data.entries()) {
        const row = rows[index];
        if (row.id !== id || row.ordinal !== start + index || !parts.every(validStoredData)) throw malformed();
      }
      const placed = messages as AgentMessage[];
      placed.forEach(placeBodies);
      return { start, messages: placed, sizes: rows.map(({ payload }) => payload.length), before: hasMore ? start : undefined };
    },
    async prompts(id: string, before?: number): Promise<PromptPage> {
      const { rows, hasMore } = await store.prompts(scope, id, before, 48);
      return { rows, before: hasMore ? rows.at(-1)?.ordinal : undefined };
    },
    /** Every prompt of the session in one read, oldest first: no transcript page is touched (`koi-store`'s `promptIndex`). */
    async promptIndex(id: string): Promise<PromptEntry[]> {
      const { rows } = await store.promptIndex(scope, id);
      return rows.map(({ created, ...row }) => created === null ? row : { ...row, created });
    },
    /** The messages holding every word of `query`, in any case, newest session first or best match first: a scan inside the store, off the JS thread. */
    async search(query: string, { limit, cursor, relevance }: SearchOptions = {}): Promise<SearchPage> {
      const { hits, next } = await store.search(scope, query, limit, cursor, relevance);
      return { hits: hits.map((hit) => ({ ...hit, role: hit.role === "user" ? "user" : "assistant" })), next: next ?? undefined };
    },
    /** The whole `output` of the tool call at `part` of `message`, of which a page holds only a preview (`ToolBody`); none for a call whose output is not kept apart. */
    async body(id: string, message: string, part: number): Promise<unknown> {
      const json = await store.body(scope, id, message, part);
      return json === null ? undefined : parseJson(json);
    },
    /** The steps of `run` in the reply `message` at `ordinal`, whole, of which a page over the wire holds a preview (`previewSteps`); none where that place holds another message. */
    async steps(id: string, message: string, ordinal: number, run: string): Promise<AgentPart[]> {
      const { rows } = await store.messages(scope, id, ordinal + 1, 1);
      const row = rows[0];
      if (!row || row.ordinal !== ordinal || row.id !== message) return [];
      const checked = await safeValidateUIMessages<AgentMessage>({ messages: [parseJson(row.payload)], metadataSchema: storedMetadata });
      if (!checked.success) throw new Error(`Stored message ${ordinal} is malformed.`);
      const [whole] = checked.data;
      placeBodies(whole);
      return stepsOf(whole, run);
    },
    async prompt(id: string, message: string): Promise<string | undefined> {
      return await store.prompt(scope, id, message) ?? undefined;
    },
    async usage(id: string): Promise<UsageReport> {
      return usageReport(await store.usage(scope, id));
    },
    async usageOverview(filter: UsageFilter): Promise<UsageOverview> {
      const { report, days } = await store.usageOverview(scope, filter);
      return { ...usageReport(report), days: days.map(({ day, total }) => ({ day, total: usageTotals(total) })) };
    },
    /** Answers the session's digest as the store now has it, and the bytes of each message written (as held in memory, not as stored). */
    async save(info: SessionInfo, resume: NativeResume | undefined, overrides: HarnessOptions | undefined, error: string | undefined,
        messages: readonly AgentMessage[] = [], start = 0, truncateFrom?: number): Promise<{ digest: SessionDigest; sizes: number[] }> {
      const updates = messages.map((message, index) => messageUpdate(message, start + index));
      const digest = await store.save(scope, sessionRow(info, resume, overrides, error), updates, truncateFrom);
      return { digest, sizes: updates.map(({ payload }) => payload.length) };
    },
    queue: {
      async list() {
        const grouped = new Map<string, QueuedPrompt[]>();
        for (const { session, followUp: { id, text, images, note } } of await store.followUps(scope)) {
          let rows = grouped.get(session);
          if (!rows) grouped.set(session, rows = []);
          rows.push({ id, text, images, note: note ?? undefined });
        }
        return grouped;
      },
      enqueue: (id: string, prompt: QueuedPrompt, files: Attachment[]) => store.enqueue(scope, id, prompt, JSON.stringify(files)),
      async files(id: string, prompt: string) {
        const files = attachmentArray.parse(JSON.parse(await store.followUpFiles(scope, id, prompt)));
        checkAttachments(files);
        return files;
      },
      edit: (id: string, prompt: string, text: string) => store.editFollowUp(scope, id, prompt, text),
      note: (id: string, prompt: string, note: string | undefined) => store.noteFollowUp(scope, id, prompt, note),
      order: (id: string, prompts: string[]) => store.orderFollowUps(scope, id, prompts),
      remove: (id: string, prompt: string) => store.removeFollowUp(scope, id, prompt),
      claim: (info: SessionInfo, resume: NativeResume | undefined, overrides: HarnessOptions | undefined, message: AgentMessage, ordinal: number) =>
        store.claimFollowUp(scope, sessionRow(info, resume, overrides), messageUpdate(message, ordinal)),
    },
    remove: (id: string) => store.remove(scope, id),
    /**
     * Archives the session as `info` says (`archived` set): its messages and `extra` (what the host keeps beside them)
     * become one compressed blob. Answers the bytes before and after.
     */
    archive: (info: SessionInfo, resume: NativeResume | undefined, overrides: HarnessOptions | undefined, extra: string) =>
      store.archive(scope, sessionRow(info, resume, overrides), extra),
    /** Restores an archived session's messages exactly, saving `info`; answers the `extra` it was archived with. */
    unarchive: (info: SessionInfo, resume: NativeResume | undefined, overrides: HarnessOptions | undefined) =>
      store.unarchive(scope, sessionRow(info, resume, overrides)),
    /** The host's records of `kind` (`keptRecords`). */
    records: (kind: string) => ({
      list: () => store.records(scope, kind),
      put: (id: string, value: unknown) => store.putRecord(scope, kind, { id, payload: JSON.stringify(value) }),
      remove: (id: string) => store.removeRecord(scope, kind, id),
    }),
  };
}

/** Everything this device keeps of the host `scope` in the session database: for a machine the user forgot. */
export const forgetStoredHost = (scope: string) => (SessionStore.available() ? (database ??= new SessionStore()).removeScope(scope) : Promise.resolve());

export type KeptRecords<T> = {
  /** Resolves once the kept records are in. */
  loaded: Promise<void>;
  /** Every record, in the order first written; reading it tracks them all. */
  all(): readonly T[];
  get(id: string): T | undefined;
  /** Writes `value` under `id` now (in memory at once, to the database in the background). */
  set(id: string, value: T): void;
  remove(id: string): void;
};

/**
 * A host's small structured records of `kind` (a delegation ledger): all read once, held in memory for synchronous
 * reads, each change written through to the session database by itself. Without one (the web, a host kept nowhere)
 * they last this run. A record the schema no longer reads is dropped (no migrations).
 */
export function keptRecords<T>(storage: SessionStorage | undefined, kind: string, schema: z.ZodType<T>): KeptRecords<T> {
  const kept = signal<ReadonlyMap<string, T>>(new Map());
  const store = storage?.records(kind);
  const touched = new Set<string>();
  // One write at a time, in the order made: the database runs each call on a pool, where two could pass each other.
  let writing = Promise.resolve();
  const written = (task: () => Promise<void>) => {
    writing = writing.then(task).catch((error) => console.error(`Could not keep a ${kind} record:`, error));
  };
  const loaded = store ? store.list().then((rows) => {
    const read = new Map<string, T>();
    for (const { id, payload } of rows) {
      const parsed = schema.safeParse(parseJson(payload));
      if (parsed.success) read.set(id, parsed.data);
      else written(() => store.remove(id));
    }
    // A write before the kept records came wins over the kept one of its id.
    kept.update((now) => new Map([...[...read].filter(([id]) => !touched.has(id)), ...now]));
  }) : Promise.resolve();
  return {
    loaded,
    all: () => [...kept().values()],
    get: (id) => kept().get(id),
    set(id, value) {
      touched.add(id);
      kept.update((all) => new Map(all).set(id, value));
      if (store) written(() => store.put(id, value));
    },
    remove(id) {
      touched.add(id);
      kept.update((all) => {
        const next = new Map(all);
        next.delete(id);
        return next;
      });
      if (store) written(() => store.remove(id));
    },
  };
}
export type SessionStorage = ReturnType<typeof sessionStore>;
