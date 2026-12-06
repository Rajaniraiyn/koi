// How long the agent has been at its turn, ticking each second while it works:
// from when the host started the turn (its prompt's `createdAt`), so every device,
// whenever it opened the session, counts the same.
import { effect, signal, untracked } from "nsh";
import type { AgentMessage } from "../host/messages";
import { lastPrompt } from "./turns";

export function turnClock(messages: () => readonly AgentMessage[], busy: () => boolean) {
  /** When this device first saw the turn, for a prompt that carries no start. */
  const seen = signal(Date.now());
  const now = signal(Date.now());
  const start = () => lastPrompt(messages())?.metadata?.createdAt ?? seen();
  effect(() => {
    if (!busy()) return;
    seen.set(Date.now());
    // Each tick lands on a whole second of the turn, so two devices turn over together.
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => untracked(() => (now.set(Date.now()), (timer = setTimeout(tick, 1000 - ((Date.now() - start()) % 1000)))));
    tick();
    return () => clearTimeout(timer);
  });
  return () => Math.max(0, Math.floor((now() - start()) / 1000));
}
