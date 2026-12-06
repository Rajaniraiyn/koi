// A machine's terminals: shells in its workspaces (`terminal/pty.ts`), each
// with the tail of what it wrote, so a view opened late (a panel shown again, a
// phone that pairs, a mirror that reconnects) draws the screen it missed. The
// tail counts from the shell's start: a subscriber that saw part of it (by
// `from`) gets only the rest.
import type { Pty } from "../terminal/pty";

/** What a terminal's subscriber hears: output, then (last) how its shell exited. */
export type TerminalEvent = { data: string } | { exit: number | null };

/** How much of a terminal's output it keeps for late subscribers. */
export const scrollbackLength = 64 * 1024;

/** A shell's output as it is kept: its tail, and where that tail starts in all it wrote. */
export class Scrollback {
  private text = "";
  /** How much of the output came before `text`. */
  private start = 0;
  exit?: number | null;
  ended = false;

  add(data: string) {
    this.text += data;
    if (this.text.length > scrollbackLength * 2) {
      // At a line's start where there is one, rather than within an escape sequence.
      const cut = this.text.indexOf("\n", this.text.length - scrollbackLength) + 1 || this.text.length - scrollbackLength;
      this.text = this.text.slice(cut);
      this.start += cut;
    }
  }

  /** Everything written so far. */
  get end() {
    return this.start + this.text.length;
  }

  /** What a subscriber that has seen up to `from` missed: from there when it is still kept, else the whole tail. */
  since(from = 0) {
    return this.text.slice(Math.max(0, Math.min(this.text.length, from - this.start)));
  }
}

type Entry = { pty: Pty; output: Scrollback; listeners: Set<(event: TerminalEvent) => void> };

/** The terminals of a host: opened with `spawn` (a `spawnShell`). */
export function terminals(spawn: (cwd: string, cols: number, rows: number) => Promise<Pty>) {
  const open = new Map<string, Entry>();
  const entry = (id: string) => {
    const found = open.get(id);
    if (!found) throw new Error("That terminal is closed");
    return found;
  };
  return {
    async open(cwd: string, cols: number, rows: number) {
      const pty = await spawn(cwd, cols, rows);
      const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const created: Entry = { pty, output: new Scrollback(), listeners: new Set() };
      open.set(id, created);
      pty.onData((data) => {
        created.output.add(data);
        created.listeners.forEach((listener) => listener({ data }));
      });
      pty.onExit((code) => {
        created.output.exit = code;
        created.output.ended = true;
        created.listeners.forEach((listener) => listener({ exit: code }));
      });
      return id;
    },
    write: (id: string, data: string) => entry(id).pty.write(data),
    resize: (id: string, cols: number, rows: number) => entry(id).pty.resize(cols, rows),
    close(id: string) {
      const closing = open.get(id);
      open.delete(id);
      if (!closing) return;
      closing.pty.kill();
      // Its subscribers (a mirror's too) hear it end, killed.
      if (!closing.output.ended) closing.listeners.forEach((listener) => listener({ exit: null }));
      closing.listeners.clear();
    },
    /**
     * Calls `listener` with what the terminal wrote after `from` (all it keeps: one `{ data }`), then with its output
     * as it comes, and its exit; a closed terminal's, at once, an exit. Returns the unsubscribe.
     */
    subscribe(id: string, listener: (event: TerminalEvent) => void, from = 0) {
      const found = open.get(id);
      if (!found) {
        listener({ exit: null });
        return () => {};
      }
      const missed = found.output.since(from);
      if (missed) listener({ data: missed });
      if (found.output.ended) listener({ exit: found.output.exit ?? null });
      else found.listeners.add(listener);
      return () => void found.listeners.delete(listener);
    },
    /** How much the terminal has written: where a subscriber that saw all of it resumes from. */
    end: (id: string) => open.get(id)?.output.end ?? 0,
  };
}
