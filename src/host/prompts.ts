// The owning host sends, steers and queues prompts. Only a healthy finish on this host drains its queue automatically.
import { generateId } from "ai";
import { agents } from "./agents";
import { checkAttachments, type Attachment } from "./attachments";
import type { Origin } from "./messages";
import type { SessionStorage } from "./session-store";
import type { QueuedPrompt, Sessions } from "./sessions";

const uncertain = "Delivery unconfirmed. Review before sending again.";

/** `interrupts` says whether a session's harness lets the user interrupt its turn to send at once (`Harness.interrupts`). */
export function createPrompts(sessions: Sessions, storage?: SessionStorage["queue"], interrupts: (session: string) => boolean = () => false) {
  // The durable backend reads attachment bodies on demand. Headless/ephemeral hosts still need their local copy.
  const attachments = new Map<string, Map<string, Attachment[]>>();
  const held = new Set<string>();
  const pending = new Map<string, Promise<unknown>>();
  const deliveries = new Map<string, { session: string; delivered: boolean }>();
  const queueOf = (id: string) => sessions.info(id)?.queue ?? [];
  const setQueue = (id: string, queue: QueuedPrompt[]) => sessions.set(id, { queue });
  void sessions.ready.then(() => {
    for (const session of sessions.list()) if (session.queue.length) held.add(session.id);
  }).catch(() => {});

  // Queue decisions and durable changes for one session must observe the same ordered snapshot.
  function serial<T>(id: string, operation: () => T | Promise<T>): Promise<T> {
    const next = (pending.get(id) ?? Promise.resolve()).catch(() => {}).then(operation);
    pending.set(id, next);
    return next.finally(() => { if (pending.get(id) === next) pending.delete(id); });
  }

  function queued(id: string, prompt: string) {
    const found = queueOf(id).find((each) => each.id === prompt);
    if (!found) throw new Error("That prompt is no longer queued");
    return found;
  }

  async function filesOf(id: string, prompt: QueuedPrompt) {
    if (!prompt.images) return [];
    return storage ? storage.files(id, prompt.id) : attachments.get(id)?.get(prompt.id) ?? [];
  }

  async function remove(id: string, prompt: string) {
    if (storage) await storage.remove(id, prompt);
    attachments.get(id)?.delete(prompt);
    setQueue(id, queueOf(id).filter((each) => each.id !== prompt));
  }

  async function startQueued(id: string, prompt: QueuedPrompt) {
    const files = await filesOf(id, prompt);
    await sessions.claimFollowUp(id, prompt, files);
    attachments.get(id)?.delete(prompt.id);
    held.delete(id);
  }

  async function drain(id: string) {
    const next = queueOf(id)[0];
    if (!next || next.note === uncertain || held.has(id) || sessions.busy(id)) return;
    await startQueued(id, next);
  }

  async function enqueue(id: string, text: string, files: Attachment[], note?: string) {
    const item = { id: generateId(), text, images: files.length, note };
    if (storage) await storage.enqueue(id, item, files);
    else if (files.length) {
      const local = attachments.get(id) ?? new Map<string, Attachment[]>();
      local.set(item.id, files);
      attachments.set(id, local);
    }
    sessions.set(id, { queue: [...queueOf(id), item], updated: Date.now() });
    await drain(id);
  }

  async function mark(id: string, prompt: string, note: string | undefined) {
    if (storage) await storage.note(id, prompt, note);
    setQueue(id, queueOf(id).map((row) => row.id === prompt ? { ...row, note } : row));
  }

  // Let the SDK finish publishing its turn before preparing a new one. A mirror can leave without affecting it.
  sessions.onEnd((id, status) => {
    if (status === "error") held.add(id);
    for (const [prompt, delivery] of deliveries) if (delivery.session === id && !delivery.delivered) deliveries.delete(prompt);
    setTimeout(() => {
      if (!held.has(id) && queueOf(id).length) {
        void serial(id, () => sessions.withSession(id, () => drain(id))).catch((error) => console.error("Could not start a queued prompt:", error));
      }
    });
  });

  /** Sends the queued prompt `taken` now: a turn of its own when the session is idle, else a steer at the agent's next step. */
  async function sendNow(id: string, taken: QueuedPrompt) {
    const prompt = taken.id;
    if (deliveries.has(prompt)) throw new Error("The harness has not confirmed delivery yet");
    if (!sessions.busy(id)) return startQueued(id, taken);
    const files = await filesOf(id, taken);
    // If the host dies between steering and receiving the result, the user can review the uncertain delivery.
    if (storage) {
      await mark(id, prompt, uncertain);
      const delivery = { session: id, delivered: false };
      deliveries.set(prompt, delivery);
      const submitted = await sessions.steer(id, taken.text, files, (delivered) => {
        if (deliveries.get(prompt) !== delivery) return;
        if (!delivered) {
          deliveries.delete(prompt);
          return;
        }
        delivery.delivered = true;
        void serial(id, async () => {
          try {
            if (queueOf(id).some((row) => row.id === prompt)) await remove(id, prompt);
          } finally {
            deliveries.delete(prompt);
          }
        }).catch((error) => console.error("Could not confirm delivery of the queued prompt:", error));
      });
      if (submitted) return;
      deliveries.delete(prompt);
      await mark(id, prompt, taken.note);
    } else if (await sessions.steer(id, taken.text, files)) return remove(id, prompt);
    if (!sessions.busy(id)) return startQueued(id, taken);
    held.delete(id);
  }

  return {
    /** `origin`: the agent that sends it, shown on the prompt a turn of its own makes; a steer or a queued prompt does not carry it. */
    send(id: string, text: string, files: Attachment[] = [], origin?: Origin) {
      return serial(id, async () => {
        checkAttachments(files);
        if (!sessions.running(id) && !sessions.busy(id)) {
          held.delete(id);
          sessions.begin(id, text, files, undefined, origin);
          return;
        }
        if (await sessions.steer(id, text, files)) return;
        // Files and all: what the agent cannot read now it reads first thing next turn.
        const agent = sessions.info(id)?.agent;
        await enqueue(id, text, files, sessions.running(id) && agent ? `${agents[agent].label} reads no messages mid-turn: this goes once it finishes` : undefined);
      });
    },
    regenerate(id: string) {
      return serial(id, async () => {
        if (sessions.busy(id)) throw new Error("The agent is still at work");
        held.delete(id);
        await sessions.regenerate(id);
      });
    },
    queue(id: string, text: string, files: Attachment[] = []) {
      return serial(id, async () => {
        checkAttachments(files);
        if (text.trim() || files.length) await enqueue(id, text, files);
      });
    },
    edit(id: string, prompt: string, text: string) {
      return serial(id, async () => {
        await sessions.ready;
        queued(id, prompt);
        if (storage) await storage.edit(id, prompt, text);
        setQueue(id, queueOf(id).map((row) => (row.id === prompt ? { ...row, text } : row)));
      });
    },
    move(id: string, prompt: string, index: number) {
      return serial(id, async () => {
        await sessions.ready;
        const moving = queued(id, prompt);
        const rest = queueOf(id).filter((each) => each.id !== prompt);
        const at = Math.max(0, Math.min(rest.length, index));
        const queue = [...rest.slice(0, at), moving, ...rest.slice(at)];
        if (storage) await storage.order(id, queue.map(({ id }) => id));
        setQueue(id, queue);
      });
    },
    take(id: string, prompt: string, now = false) {
      return serial(id, async () => {
        await sessions.ready;
        const taken = queued(id, prompt);
        if (!now) return remove(id, prompt);
        return sendNow(id, taken);
      });
    },
    /**
     * Sends a pending steer or a queued prompt at once, whichever `message` is, and interrupting the agent's step where
     * needed. Once: a steer or row that is gone (read, sent, removed) is left alone, so a repeated call does nothing.
     * One path per runtime: where the agent has its own way to read what it holds now (`deliverNow`: Claude Code), the
     * message is steered if it was queued, and the agent reads it with its turn going on; otherwise (Codex, ACP) the
     * turn is stopped, which interrupts the agent natively, and the message starts a turn of its own, whatever holds the
     * queue after a stop: the user asked for it. Background runs are stopped with the turn (`subagentRuns.settle`).
     * TODO: leave background runs going when the turn is interrupted to send: the ledger can tell (`settle(finished)`), but Claude
     * Code's CLI ends them with an interrupt unless Koi shows a per-task stop (`perTaskStopAffordance`), and Codex's and ACP's are unchecked.
     * A harness that cannot interrupt gets the queue's plain "Send now" (a steer at its next step) and nothing for a steer.
     */
    interrupt(id: string, message: string) {
      return serial(id, async () => {
        await sessions.ready;
        const row = queueOf(id).find((each) => each.id === message);
        if (!interrupts(id)) return row ? sendNow(id, row) : undefined;
        if (!sessions.busy(id)) return row ? startQueued(id, row) : undefined;
        if (row && deliveries.has(message)) throw new Error("The harness has not confirmed delivery yet");
        if (!row && !sessions.holdsSteer(id, message)) return;
        if (await sessions.canDeliverNow(id)) {
          if (row) await sendNow(id, row);
          await sessions.deliverNow(id);
          return;
        }
        const steer = row ? undefined : sessions.claimSteer(id, message);
        if (!row && steer === undefined) return;
        await sessions.stop(id);
        if (sessions.busy(id)) throw new Error("The agent is still at work");
        if (row) await startQueued(id, row);
        else if (steer !== undefined) {
          held.delete(id);
          sessions.markSteerSent(id, message);
          sessions.begin(id, steer.text, steer.files, message);
        }
      });
    },
    stop(id: string) {
      const stop = async () => {
        if (sessions.busy(id)) held.add(id);
        await sessions.stop(id);
      };
      return sessions.busy(id) ? stop() : serial(id, stop);
    },
    forget(id: string) {
      attachments.delete(id);
      held.delete(id);
      for (const [prompt, delivery] of deliveries) if (delivery.session === id) deliveries.delete(prompt);
    },
  };
}
