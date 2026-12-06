// What becomes of a prompt a user sends: the next turn, a steer of the running one, or a place in the session's queue.
//
// The rules, in one place:
// - A turn runs: `send` steers it where the agent reads messages mid-turn, else queues the prompt (saying why). Images
//   never steer: they queue.
// - No turn runs: `send` starts one. After a turn that failed or was stopped too: a dead turn is not steered.
// - Retry runs the last prompt's turn again, once no turn runs: a turn that begins, like a sent prompt's.
// - A queued prompt goes as a turn of its own when the running turn finishes. When it failed or was stopped the queue
//   is held: the user may not want what waits any more. It stays until the user acts: any turn that begins (a prompt
//   sent, Send now, a prompt queued with none running) releases it.
// The host keeps the queue, so it goes on with no device connected.
import { generateId } from "ai";
import { agents } from "./agents";
import { checkImages, type ImageAttachment } from "./images";
import type { Sessions } from "./sessions";

type Queued = { id: string; text: string; images: ImageAttachment[]; note?: string };

export function createPrompts(sessions: Sessions) {
  const queues = new Map<string, Queued[]>();
  /** The sessions whose last turn was stopped or failed: their queue waits for the user. */
  const held = new Set<string>();
  const queueOf = (id: string) => queues.get(id) ?? [];
  /** Replaces the session's queue, and lists it (without its images). */
  const setQueue = (id: string, next: Queued[]) => {
    queues.set(id, next);
    sessions.set(id, { queue: next.map(({ id, text, images, note }) => ({ id, text, images: images.length, note })) });
  };
  const queued = (id: string, prompt: string) => {
    const found = queueOf(id).find((each) => each.id === prompt);
    if (!found) throw new Error("That prompt is no longer queued");
    return found;
  };
  /** Starts a turn of its own with the queue's first prompt, when none runs. */
  const drain = (id: string) => {
    const [next, ...rest] = queueOf(id);
    if (!next || sessions.busy(id)) return;
    setQueue(id, rest);
    begin(id, next.text, next.images);
  };
  /** A turn starts: whatever ended before it no longer holds the queue. */
  const begin = (id: string, text: string, images: ImageAttachment[]) => {
    held.delete(id);
    sessions.begin(id, text, images);
  };
  const enqueue = (id: string, text: string, images: ImageAttachment[], note?: string) => {
    setQueue(id, [...queueOf(id), { id: generateId(), text, images, note }]);
    sessions.set(id, { updated: Date.now() });
    drain(id);
  };

  // A turn ended: the queue's next prompt goes (a tick later, once the SDK has finished writing the turn's end),
  // unless the turn failed or was stopped.
  sessions.onEnd((id, status) => {
    if (status === "error") held.add(id);
    setTimeout(() => !held.has(id) && drain(id));
  });

  async function send(id: string, text: string, images: ImageAttachment[] = []) {
    checkImages(images);
    if (!sessions.running(id)) return begin(id, text, images);
    if (images.length) throw new Error("Images go with a new prompt: queue them, or send them once the agent finishes");
    if (await sessions.steer(id, text)) return;
    // Still running: its agent reads nothing mid-turn. Ended meanwhile: the prompt is the next turn's.
    const agent = sessions.info(id)?.agent;
    enqueue(id, text, [], sessions.running(id) && agent ? `${agents[agent].label} reads no messages mid-turn: this goes once it finishes` : undefined);
  }

  return {
    send,
    /** Runs the last prompt's turn again (`Sessions.regenerate`); what was queued behind it goes after it. */
    async regenerate(id: string) {
      if (sessions.busy(id)) throw new Error("The agent is still at work");
      held.delete(id);
      sessions.regenerate(id);
    },
    /** Queues a prompt for when the running turn ends; with none running, the queue goes now. */
    async queue(id: string, text: string, images: ImageAttachment[] = []) {
      sessions.chat(id);
      checkImages(images);
      if (text.trim() || images.length) enqueue(id, text, images);
    },
    edit(id: string, prompt: string, text: string) {
      queued(id, prompt);
      setQueue(id, queueOf(id).map((each) => (each.id === prompt ? { ...each, text } : each)));
    },
    move(id: string, prompt: string, index: number) {
      const moving = queued(id, prompt);
      const rest = queueOf(id).filter((each) => each !== moving);
      const at = Math.max(0, Math.min(rest.length, index));
      setQueue(id, [...rest.slice(0, at), moving, ...rest.slice(at)]);
    },
    /** Takes a prompt out of the queue: dropped, or with `now`, sent now (`send`). */
    async take(id: string, prompt: string, now = false) {
      const taken = queued(id, prompt);
      if (now && taken.images.length && sessions.running(id)) throw new Error("Images go with a new prompt: this one waits for the agent to finish");
      setQueue(id, queueOf(id).filter((each) => each !== taken));
      if (now) await send(id, taken.text, taken.images);
    },
    /** Stops the session's turn; what was queued behind it waits. */
    async stop(id: string) {
      if (sessions.busy(id)) held.add(id);
      await sessions.stop(id);
    },
    /** The session is gone: so is its queue. */
    forget(id: string) {
      queues.delete(id);
      held.delete(id);
    },
  };
}
