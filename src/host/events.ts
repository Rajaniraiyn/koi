export type HostEvent = { type: "lists" } | { type: "turn"; session: string };

export function createEvents() {
  const observers = new Set<(event: HostEvent) => void>();
  return {
    tell: (event: HostEvent) => observers.forEach((observer) => observer(event)),
    /** Calls `observer` after the workspaces or sessions change, and when a turn starts; returns the unsubscribe. */
    observe(observer: (event: HostEvent) => void) {
      observers.add(observer);
      return () => void observers.delete(observer);
    },
  };
}
export type Events = ReturnType<typeof createEvents>;
