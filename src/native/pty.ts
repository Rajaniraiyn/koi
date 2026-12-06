// Pseudo-terminals (`koi-pty`): output and exit as listeners, input, size and end as calls. Only desktops run them (`canSpawn`).
import { Pty as Shell } from "koi-pty";

/** A running shell. */
export type Pty = {
  /** Types `data` (keys, pastes, the terminal's answers). */
  write(data: string): void;
  /** The terminal's size in cells changed. */
  resize(cols: number, rows: number): void;
  /** The folder the shell last reported it is in (OSC 7), for a title; `undefined` until it does (and for implementations that cannot tell). */
  folder?(): string | undefined;
  /** Ends the shell, as closing its terminal does; `onExit` follows. */
  kill(): void;
  /** Calls `listener` with its output, whole characters at a time (what came before the first listener, at once); returns the unsubscribe. */
  onData(listener: (data: string) => void): () => void;
  /** Calls `listener` once it ended, with its exit status (`null`: a signal ended it), at once if it has; returns the unsubscribe. */
  onExit(listener: (code: number | null) => void): () => void;
};

/** Whether this machine runs shells: macOS, Windows and Linux. */
export const canSpawn: boolean = Shell.available();

/** Fans `terminal`'s events out to listeners, keeping output that precedes the first one. */
function adapt(terminal: Shell): Pty {
  const dataListeners = new Set<(data: string) => void>();
  const exitListeners = new Set<(code: number | null) => void>();
  // The prompt prints before anyone listens.
  let unread = "";
  let exit: { code: number | null } | undefined;
  // Read before the terminal is disposed.
  let lastFolder: string | undefined;

  void (async () => {
    for (let event = await terminal.next(); event; event = await terminal.next()) {
      if (event.data) {
        if (dataListeners.size) for (const listener of dataListeners) listener(event.data);
        else unread += event.data;
      }
      if (event.exited) {
        exit = { code: event.code ?? null };
        lastFolder = terminal.folder() ?? undefined;
        for (const listener of exitListeners) listener(exit.code);
        exitListeners.clear();
        terminal.dispose();
        return;
      }
    }
  })();

  return {
    write(data) {
      if (!exit) terminal.write(data);
    },
    resize(cols, rows) {
      if (!exit) terminal.resize(cols, rows);
    },
    kill() {
      if (!exit) terminal.kill();
    },
    folder: () => (exit ? lastFolder : (terminal.folder() ?? undefined)),
    onData(listener) {
      dataListeners.add(listener);
      if (unread) {
        const data = unread;
        unread = "";
        listener(data);
      }
      return () => dataListeners.delete(listener);
    },
    onExit(listener) {
      if (exit) {
        listener(exit.code);
        return () => {};
      }
      exitListeners.add(listener);
      return () => exitListeners.delete(listener);
    },
  };
}

/** Starts the user's login shell in `cwd`, `cols` × `rows` cells. Rejects where shells do not run (`canSpawn`), when the app's capabilities grant neither the shell nor `cwd` (`ERR_ACCESS_DENIED`), or when it does not start. */
export async function spawnShell(cwd: string, cols: number, rows: number): Promise<Pty> {
  return adapt(new Shell(cwd, cols, rows));
}

/**
 * Starts `program` (granted by capabilities.process.execute, by its name or path) with `args` in a pseudo-terminal in
 * `cwd`, `cols` × `rows` cells: `ssh`'s sign-in prompt, a shell on an SSH machine. It gets what a child gets, and the
 * user's session (their SSH agent) only if it is `ssh`. Rejects as `spawnShell` does.
 */
export async function spawnPty(program: string, args: string[], cwd: string, cols: number, rows: number): Promise<Pty> {
  return adapt(Shell.spawn(program, args, cwd, cols, rows));
}
