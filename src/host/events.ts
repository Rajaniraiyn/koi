import type { AgentMessage } from "./messages";

/** `turn`: a turn started, or ended (a mirror that missed it reads the chat again). `message`: a reply changed outside any turn (a background run went on): its new state. */
export type HostEvent = { type: "lists" } | { type: "turn"; session: string } | { type: "message"; session: string; message: AgentMessage };

export function createEvents() {
  const observers = new Set<(event: HostEvent) => void>();
  return {
    tell: (event: HostEvent) => observers.forEach((observer) => observer(event)),
    /** Calls `observer` after the workspaces or sessions change, when a turn starts, and when a reply changes outside a turn; returns the unsubscribe. */
    observe(observer: (event: HostEvent) => void) {
      observers.add(observer);
      return () => void observers.delete(observer);
    },
  };
}
export type Events = ReturnType<typeof createEvents>;
