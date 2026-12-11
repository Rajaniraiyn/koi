// Seconds into the agent's turn, counted from the prompt's `createdAt` so every device agrees.
import { effect, signal } from "nsh";
import type { AgentMessage } from "../host/messages";
import { runningSince } from "../ui/time";
import { lastPrompt } from "./turns";

/** The turn's seconds: live while `busy` (its binding wakes as the count's text changes), then where it stopped. */
export function turnClock(messages: () => readonly AgentMessage[], busy: () => boolean, session: () => string) {
  // Fallback start for a prompt without `createdAt`.
  const seen = signal(Date.now());
  // The turn's last reading: once it ends, the count stays where it stopped.
  let latest = Date.now();
  effect(() => {
    if (busy()) seen.set(Date.now());
  });
  // Another session's turn is another count: where one stopped says nothing of the next.
  effect(() => {
    void session();
    latest = Date.now();
  });
  const start = () => lastPrompt(messages())?.metadata?.createdAt ?? seen();
  return () => {
    if (busy()) latest = runningSince(start());
    return Math.max(0, Math.floor((latest - start()) / 1000));
  };
}
