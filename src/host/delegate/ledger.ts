// The delegating machine's record of its tasks, kept across restarts in the session database (a record each, written
// as it changes): enough to retry a start, follow a child, finish the run record, tell whether the agent has its result,
// and finish a cancel. The transcript is never here; it lives on the child's machine. A session's finished tasks go
// with the session (`forget`).
import { untracked } from "nsh";
import { z } from "zod";
import { accessSchema } from "../../harness/access";
import { checkoutSchema } from "../worktree";
import { keptRecords, type SessionStorage } from "../session-store";

const usageSchema = z.object({ totalTokens: z.number().optional(), costUsd: z.number().optional(), durationMs: z.number().optional() });

export const taskSchema = z.object({
  id: z.string(),
  /** The delegating session and the tool call that started the task: the id of its `data-subagent` run. */
  session: z.string(),
  run: z.string(),
  clientRequestId: z.string(),
  machine: z.object({ id: z.string(), name: z.string(), os: z.string().optional() }),
  workspace: z.string(),
  title: z.string(),
  prompt: z.string(),
  agent: z.string().optional(),
  model: z.string().optional(),
  access: accessSchema,
  isolation: z.enum(["shared", "worktree"]).optional(),
  from: z.object({ machine: z.string(), session: z.string() }),
  /** The child session, once the machine took the task. */
  remote: z.object({ session: z.string(), startedAt: z.number(), checkout: checkoutSchema.optional() }).optional(),
  status: z.enum(["running", "done", "failed", "stopped"]),
  startedAt: z.number(),
  endedAt: z.number().optional(),
  result: z.string().optional(),
  error: z.string().optional(),
  usage: usageSchema.optional(),
  /** The agent has the outcome: a wake prompt carried it, or the agent read it. */
  delivered: z.boolean(),
  /** The agent asked to cancel; `done` once the child's machine stopped it. */
  cancel: z.object({ reason: z.string().optional(), done: z.boolean() }).optional(),
});
export type Task = z.infer<typeof taskSchema>;

export function createLedger(storage: SessionStorage | undefined) {
  const kept = keptRecords(storage, "task", taskSchema);
  const all = () => kept.all();
  return {
    loaded: kept.loaded,
    all,
    find: kept.get,
    /** The task `clientRequestId` made in `session`: a repeated call finds it. */
    byRequest: (session: string, clientRequestId: string) => all().find((task) => task.session === session && task.clientRequestId === clientRequestId),
    add: (task: Task) => kept.set(task.id, task),
    update(id: string, patch: Partial<Task>) {
      const task = untracked(() => kept.get(id));
      if (task) kept.set(id, { ...task, ...patch });
      return kept.get(id);
    },
    /** Drops the tasks `keep` says no to (finished tasks of a session that is gone). */
    forget(keep: (task: Task) => boolean) {
      for (const task of untracked(all)) if (!keep(task)) kept.remove(task.id);
    },
  };
}
export type Ledger = ReturnType<typeof createLedger>;
