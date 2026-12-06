// A connection's state: up, reconnecting (calls wait) or offline (calls fail). The owner `settle`s it; calls await `ready`.
import { signal, untracked } from "nsh";
import type { Connection } from "../host";

export class OfflineError extends Error {
  constructor(name: string) {
    super(`${name} is offline`);
    this.name = "OfflineError";
  }
}

/** `reconnecting` until first settled; `name()` names the machine in an `OfflineError`. */
export function connectionState(name: () => string) {
  const connection = signal<Connection>("reconnecting");
  const waiting = new Set<{ resolve: () => void; reject: (error: Error) => void }>();
  return {
    connection,
    settle(next: Connection) {
      connection.set(next);
      if (next === "reconnecting") return;
      for (const each of waiting) {
        if (next === "connected") each.resolve();
        else each.reject(new OfflineError(name()));
      }
      waiting.clear();
    },
    ready(): Promise<void> {
      const now = untracked(connection);
      if (now === "connected") return Promise.resolve();
      if (now === "offline") return Promise.reject(new OfflineError(name()));
      return new Promise<void>((resolve, reject) => void waiting.add({ resolve, reject }));
    },
  };
}
export type ConnectionState = ReturnType<typeof connectionState>;
