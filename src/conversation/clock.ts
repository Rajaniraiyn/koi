// Seconds into the agent's turn, counted from the prompt's `createdAt` so every device agrees.
import { effect, signal } from "nsh";
import type { AgentMessage } from "../host/messages";
import { ticker } from "../ui/ticker";
import { lastPrompt } from "./turns";

const second = ticker(1000);

export function turnClock(messages: () => readonly AgentMessage[], busy: () => boolean) {
  // Fallback start for a prompt without `createdAt`.
  const seen = signal(Date.now());
  // The turn's last reading: once it ends, the count stays where it stopped.
  let latest = Date.now();
  effect(() => {
    if (busy()) seen.set(Date.now());
  });
  const start = () => lastPrompt(messages())?.metadata?.createdAt ?? seen();
  return () => {
    if (busy()) latest = second();
    return Math.max(0, Math.floor((latest - start()) / 1000));
  };
}
