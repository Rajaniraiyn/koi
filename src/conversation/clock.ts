// Seconds into the agent's turn, counted from the prompt's `createdAt` so every device agrees.
import { effect, signal, untracked } from "nsh";
import type { AgentMessage } from "../host/messages";
import { lastPrompt } from "./turns";

export function turnClock(messages: () => readonly AgentMessage[], busy: () => boolean) {
  // Fallback start for a prompt without `createdAt`.
  const seen = signal(Date.now());
  const now = signal(Date.now());
  const start = () => lastPrompt(messages())?.metadata?.createdAt ?? seen();
  effect(() => {
    if (!busy()) return;
    seen.set(Date.now());
    // Ticks land on whole seconds of the turn so devices turn over together.
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => untracked(() => (now.set(Date.now()), (timer = setTimeout(tick, 1000 - ((Date.now() - start()) % 1000)))));
    tick();
    return () => clearTimeout(timer);
  });
  return () => Math.max(0, Math.floor((now() - start()) / 1000));
}
