// Where a connection to another machine is, for whatever carries it (a mirror's channel, an SSH link): up, being
// retried (calls wait for it), or given up on (calls fail at once). The owner says which (`settle`); a call waits on
// `ready`.
import { signal, untracked } from "nsh";
import type { Connection } from "../host";

/** Thrown by a call to a machine that is offline: its owner gave up reconnecting. */
export class OfflineError extends Error {
  constructor(name: string) {
    super(`${name} is offline`);
    this.name = "OfflineError";
  }
}

/** A connection's state, `reconnecting` until first settled; `name()` names the machine in an `OfflineError`. */
export function connectionState(name: () => string) {
  const connection = signal<Connection>("reconnecting");
  /** The calls made while it reconnects: they go once it is back, and fail if it goes offline. */
  const waiting = new Set<{ resolve: () => void; reject: (error: Error) => void }>();
  return {
    connection,
    /** Moves to `next`: connected, the waiting calls go; offline, they fail. */
    settle(next: Connection) {
      connection.set(next);
      if (next === "reconnecting") return;
      for (const each of waiting) {
        if (next === "connected") each.resolve();
        else each.reject(new OfflineError(name()));
      }
      waiting.clear();
    },
    /** Resolves once a call can go: at once while connected, after the reconnect while reconnecting; fails while offline. */
    ready(): Promise<void> {
      const now = untracked(connection);
      if (now === "connected") return Promise.resolve();
      if (now === "offline") return Promise.reject(new OfflineError(name()));
      return new Promise<void>((resolve, reject) => void waiting.add({ resolve, reject }));
    },
  };
}
export type ConnectionState = ReturnType<typeof connectionState>;
