// What becomes of a sent prompt: the next turn, a steer of the running one, or a place in the session's queue.
// - A turn runs: `send` steers where the agent reads messages mid-turn, else queues the prompt. Images never steer.
// - No turn runs (or it failed or was stopped): `send` starts one.
// - A queued prompt goes as its own turn when the running one finishes. After a failed or stopped turn the queue is held
//   until the user acts: any turn that begins releases it.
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
  const setQueue = (id: string, next: Queued[]) => {
    queues.set(id, next);
    sessions.set(id, { queue: next.map(({ id, text, images, note }) => ({ id, text, images: images.length, note })) });
  };
  const queued = (id: string, prompt: string) => {
    const found = queueOf(id).find((each) => each.id === prompt);
    if (!found) throw new Error("That prompt is no longer queued");
    return found;
  };
  const drain = (id: string) => {
    const [next, ...rest] = queueOf(id);
    if (!next || sessions.busy(id)) return;
    setQueue(id, rest);
    begin(id, next.text, next.images);
  };
  const begin = (id: string, text: string, images: ImageAttachment[]) => {
    held.delete(id);
    sessions.begin(id, text, images);
  };
  const enqueue = (id: string, text: string, images: ImageAttachment[], note?: string) => {
    setQueue(id, [...queueOf(id), { id: generateId(), text, images, note }]);
    sessions.set(id, { updated: Date.now() });
    drain(id);
  };

  // The next queued prompt goes a tick after the turn ends, once the SDK has written its end.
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
    async regenerate(id: string) {
      if (sessions.busy(id)) throw new Error("The agent is still at work");
      held.delete(id);
      sessions.regenerate(id);
    },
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
    async take(id: string, prompt: string, now = false) {
      const taken = queued(id, prompt);
      if (now && taken.images.length && sessions.running(id)) throw new Error("Images go with a new prompt: this one waits for the agent to finish");
      setQueue(id, queueOf(id).filter((each) => each !== taken));
      if (now) await send(id, taken.text, taken.images);
    },
    async stop(id: string) {
      if (sessions.busy(id)) held.add(id);
      await sessions.stop(id);
    },
    forget(id: string) {
      queues.delete(id);
      held.delete(id);
    },
  };
}
