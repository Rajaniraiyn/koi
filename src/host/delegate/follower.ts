// Follows one delegated task until it ends, however long that takes: starts it on its machine (the request id makes a
// retry harmless), waits for the child session to finish, and records the outcome. A machine that drops out is retried
// with growing waits (`backoff`) and shown `reconnecting` or `offline`; an answer that can only repeat (the machine
// refused the task, the child was removed) ends it as failed. It holds no state of its own, so a restart that finds the
// task still running in the ledger follows it again.
import { sleep } from "../../lib/sleep";
import { messageOf } from "../../lib/errors";
import { type Connection, type Host, busy } from "..";
import type { AgentMessage } from "../messages";
import { queuedOf } from "../sessions";
import type { Task } from "./ledger";
import { codeOf, type TaskRequest } from "./protocol";

/** What the follower sees of a running child, beyond the ledger: shown on the run record. */
export type Observed = { blocked?: "question" | "approval"; link?: "reconnecting" | "offline"; summary?: string; blockedOn?: string; /** The approval the child waits on: its id and the reply (run) it belongs to. */ approval?: { id: string; run: string } };
export type Outcome = { status: "done" | "failed" | "stopped"; result?: string; error?: string; usage?: Task["usage"] };

export type FollowContext = {
  /** The task as the ledger has it now. */
  task(): Task;
  /** The task's machine, once this device knows it. */
  host(): Host | undefined;
  /** Called with the child session once its machine took the task. */
  started(remote: NonNullable<Task["remote"]>): void;
  /** Called once the child's machine stopped the child on the agent's cancel. */
  cancelled(): void;
  /** What the follower sees of the child while it runs. */
  observe(observed: Observed): void;
  /** The task is over. */
  finish(outcome: Outcome): void;
  /** Whether the host still follows (false after it closed). */
  alive(): boolean;
  /** Ms between looks at a child that runs. */
  poll: number;
  /** Ms a child's reply may stay unfinished while it is quiet before it counts as stopped there. */
  quiet: number;
  /** Ms to wait before try number `attempt` (1 for the first retry). */
  backoff(attempt: number): number;
};

export const textOf = (message: AgentMessage) => message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n").trim();

/** What the user is asked on the child's machine, from its last reply. */
function pendingIn(message?: AgentMessage): { kind: "question" | "approval"; on: string; approval?: { id: string; run: string } } | undefined {
  for (const part of message?.parts ?? []) {
    if (part.type === "data-question" && part.data.status === "pending") return { kind: "question", on: part.data.questions[0]?.question ?? "A question" };
    if ("state" in part && part.state === "approval-requested") {
      return { kind: "approval", on: part.type === "dynamic-tool" ? part.toolName : part.type.replace(/^tool-/, ""), approval: { id: part.approval?.id ?? part.toolCallId, run: message?.id ?? part.toolCallId } };
    }
  }
}

/** A one-line account of what the child is doing: its last tool, else the last line it said. */
function progressOf(message?: AgentMessage): string | undefined {
  const parts = message?.parts ?? [];
  const tool = parts.findLast((part) => part.type === "dynamic-tool" || part.type.startsWith("tool-"));
  if (tool) return `Using ${tool.type === "dynamic-tool" ? tool.toolName : tool.type.replace(/^tool-/, "")}`;
  const said = message ? textOf(message).split("\n").findLast(Boolean) : undefined;
  return said && said.length > 140 ? `${said.slice(0, 140)}…` : said;
}

/** An answer that retrying cannot change. */
const final = (error: unknown) => codeOf(error) !== undefined || /Not paired|No session/.test(messageOf(error));

export const requestOf = (task: Task): TaskRequest => ({
  clientRequestId: task.clientRequestId, workspace: task.workspace, agent: task.agent, model: task.model, access: task.access, isolation: task.isolation, prompt: task.prompt, title: task.title, from: task.from,
});

/** The child's last reply: from the live chat while it runs, from the kept history once it is over (a machine without a store has only the chat). */
export async function lastReply(host: Host, session: string, running: boolean): Promise<AgentMessage | undefined> {
  if (running) return host.chat(session).messages.at(-1);
  const page = host.history ? (await host.history(session)).messages : [];
  return (page.length ? page : host.chat(session).messages).at(-1);
}

/** The child session's usage since `remote.startedAt`: its totals, less what a follow-up's session had used before it was sent. */
async function usageOf(host: Host, remote: NonNullable<Task["remote"]>): Promise<Task["usage"]> {
  const report = await host.usage?.(remote.session).catch(() => undefined);
  const total = report?.total;
  const since = (now?: number, before?: number) => (now === undefined ? undefined : Math.max(0, now - (before ?? 0)));
  return { totalTokens: since(total?.totalTokens, remote.usageBefore?.totalTokens), costUsd: since(total?.costUsd, remote.usageBefore?.costUsd), durationMs: Date.now() - remote.startedAt };
}

export async function follow(context: FollowContext): Promise<void> {
  let attempt = 0;
  let seen: number | undefined;
  let quietSince: number | undefined;
  let settledAt: number | undefined;
  while (context.alive()) {
    const task = context.task();
    if (task.status !== "running") return;
    const host = context.host();
    const connection: Connection = host ? (host.connection?.() ?? "connected") : "offline";
    if (!host || connection !== "connected") {
      context.observe({ link: connection === "reconnecting" ? "reconnecting" : "offline" });
      await sleep(context.poll);
      continue;
    }
    try {
      let { remote } = task;
      if (!remote && task.cancel) return context.finish({ status: "stopped" });
      if (!remote) {
        const started = await host.startTask(requestOf(task));
        remote = { session: started.session, startedAt: started.startedAt, checkout: started.checkout };
        context.started(remote);
      }
      if (task.cancel && !task.cancel.done) {
        await host.stop(remote.session);
        context.cancelled();
      }
      const info = host.sessions().find((session) => session.id === remote.session);
      if (!info) {
        // A machine that lists no sessions yet is still loading them.
        if (host.workspaces().length || attempt > 3) return context.finish({ status: "failed", error: `The session was removed on ${task.machine.name}` });
        throw new Error("The machine has not listed its sessions yet");
      }
      attempt = 0;
      if (busy(info.status)) {
        if (seen !== info.updated || info.waiting) {
          seen = info.updated;
          const last = await lastReply(host, remote.session, true);
          const pending = info.waiting ? pendingIn(last) : undefined;
          context.observe({ blocked: pending?.kind, blockedOn: pending?.on, approval: pending?.approval, summary: progressOf(last) });
        }
        quietSince = undefined;
      } else if (info.hasMessages) {
        const last = await lastReply(host, remote.session, false);
        // A follow-up's child still shows the task before's reply until its own turn starts (a mirror's list can lag the send).
        if (last?.role === "assistant" && last.id !== remote.after) {
          // A prompt queued for the child (a follow-up with `mode: "queue"`) starts as soon as the turn before it ends, so the
          // task goes on; one that stays queued (held after a stop or an error) ends it once the child has been quiet.
          const queued = queuedOf(info) > 0 && info.status !== "error";
          const finished = (last.metadata?.completedAt !== undefined && !queued) || info.status === "error";
          // A list can say "ready" a moment before the reply it announces ends; a reply that never completes while the
          // child stays quiet was stopped there.
          if (settledAt !== info.updated) quietSince = Date.now();
          settledAt = info.updated;
          quietSince ??= Date.now();
          if (finished || task.cancel?.done || Date.now() - quietSince >= context.quiet) {
            const usage = await usageOf(host, remote);
            const result = textOf(last);
            if (queued && !task.cancel) return context.finish({ status: "done", result, usage });
            if (!finished || task.cancel) return context.finish({ status: "stopped", result, usage });
            return context.finish(info.status === "error" ? { status: "failed", result, error: result || "The agent stopped with an error", usage } : { status: "done", result, usage });
          }
        }
        context.observe({});
      }
      await sleep(context.poll);
    } catch (error) {
      if (final(error)) return context.finish({ status: "failed", error: messageOf(error) });
      attempt++;
      context.observe({ link: host.connection?.() === "offline" ? "offline" : "reconnecting" });
      await sleep(context.backoff(attempt));
    }
  }
}
