// A program run with pipes, its output a line at a time: how Koi runs `ssh` (src/ssh), whose connections carry
// everything an SSH machine does. It is not a shell's child and not nsh's: `koi-pty`'s `Child`, which gives `ssh`
// (and only `ssh`) the user's SSH agent (`SSH_AUTH_SOCK`), queues any amount of input, and does not count against
// nsh's children. Only desktops run programs (`canSpawn`).
import { Child } from "koi-pty";

/** A running program: its output as lines, its input, and its end. */
export type ChildStream = {
  /** Calls `listener` with each line of `stream` (without its `\n`), those before the first listener at once; returns the unsubscribe. */
  onLine(stream: "stdout" | "stderr", listener: (line: string) => void): () => void;
  /** Calls `listener` once it ended, with its exit status (`null`: a signal ended it), at once if it has; returns the unsubscribe. */
  onExit(listener: (code: number | null) => void): () => void;
  /** Writes `text` to its input, as is (no `\n` added). */
  write(text: string): void;
  /** Closes its input. */
  end(): void;
  /** Ends it (and what it started); `onExit` follows. */
  kill(): void;
};

/**
 * Starts `program` (granted by capabilities.process.execute) with `args` in `cwd` (granted by capabilities.fs.write).
 * Like every spawn, it is owned by no view: it starts after a microtask, outside the reactive owner that asked (nsh
 * kills a child with its owner). A line over 32 MiB ends it, the error arriving as a line of its stderr. Rejects where
 * programs do not run (`canSpawn`), when a grant is missing (`ERR_ACCESS_DENIED`), or when it does not start.
 */
export async function spawnChild(program: string, args: string[], cwd: string): Promise<ChildStream> {
  await Promise.resolve();
  const child = new Child(program, args, cwd);
  const listeners = { stdout: new Set<(line: string) => void>(), stderr: new Set<(line: string) => void>() };
  const unread: Record<"stdout" | "stderr", string[]> = { stdout: [], stderr: [] };
  const exits = new Set<(code: number | null) => void>();
  let exit: { code: number | null } | undefined;
  const lines = (stream: "stdout" | "stderr", batch: string[]) => {
    for (const line of batch) {
      if (listeners[stream].size) for (const listener of listeners[stream]) listener(line);
      else unread[stream].push(line);
    }
  };

  void (async () => {
    for (let event = await child.next(); event; event = await child.next()) {
      lines("stdout", event.stdout);
      lines("stderr", event.stderr);
      if (event.error) lines("stderr", [event.error]);
      if (event.exited) {
        exit = { code: event.code ?? null };
        for (const listener of exits) listener(exit.code);
        exits.clear();
        child.dispose();
        return;
      }
    }
  })();

  return {
    onLine(stream, listener) {
      listeners[stream].add(listener);
      unread[stream].splice(0).forEach(listener);
      return () => listeners[stream].delete(listener);
    },
    onExit(listener) {
      if (exit) return listener(exit.code), () => {};
      exits.add(listener);
      return () => exits.delete(listener);
    },
    write(text) {
      if (!exit) child.write(text);
    },
    end() {
      if (!exit) child.end();
    },
    kill() {
      if (!exit) child.kill();
    },
  };
}
