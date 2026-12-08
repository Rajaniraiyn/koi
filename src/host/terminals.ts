// A machine's terminals: shells in its workspaces, each with the tail of its output for late subscribers.
import { generateId } from "ai";
import type { Pty } from "../native/pty";

/** Output with its absolute ending offset in UTF-16 code units, working folder changes, and the exit status.
 * Older peers can send output without an offset. */
export type TerminalEvent = { data: string; end?: number } | { folder: string } | { exit: number | null };

const scrollbackLength = 64 * 1024;

/** A shell's output tail, and where it starts in all the shell wrote. */
export class Scrollback {
  private text = "";
  private start = 0;
  exit?: number | null;
  ended = false;
  /** The folder the shell last said it is in. */
  folder?: string;

  add(data: string) {
    this.text += data;
    if (this.text.length > scrollbackLength * 2) {
      // At a line's start where there is one, rather than within an escape sequence.
      const cut = this.text.indexOf("\n", this.text.length - scrollbackLength) + 1 || this.text.length - scrollbackLength;
      this.text = this.text.slice(cut);
      this.start += cut;
    }
  }

  /** How much the shell has written in all. */
  get end() {
    return this.start + this.text.length;
  }

  /** What a subscriber that has seen up to `from` missed: from there when it is still kept, else the whole tail. */
  since(from = 0) {
    return this.text.slice(Math.max(0, Math.min(this.text.length, from - this.start)));
  }
}

type Entry = { pty: Pty; output: Scrollback; listeners: Set<(event: TerminalEvent) => void> };

const broadcast = ({ listeners }: Entry, event: TerminalEvent) => {
  for (const listener of listeners) listener(event);
};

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
      const id = generateId();
      const created: Entry = { pty, output: new Scrollback(), listeners: new Set() };
      open.set(id, created);
      pty.onData((data) => {
        created.output.add(data);
        broadcast(created, { data, end: created.output.end });
        // A shell says where it is (OSC 7) in its output, so a change shows after some.
        const folder = pty.folder?.();
        if (!folder || folder === created.output.folder) return;
        created.output.folder = folder;
        broadcast(created, { folder });
      });
      pty.onExit((code) => {
        created.output.exit = code;
        created.output.ended = true;
        broadcast(created, { exit: code });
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
      if (!closing.output.ended) broadcast(closing, { exit: null });
      closing.listeners.clear();
    },
    /** Calls `listener` with the output after offset `from` and the folder, then live output, folders and the exit; a closed terminal gets an exit at once. Returns the unsubscribe. */
    subscribe(id: string, listener: (event: TerminalEvent) => void, from = 0) {
      const found = open.get(id);
      if (!found) {
        listener({ exit: null });
        return () => {};
      }
      const missed = found.output.since(from);
      if (missed) listener({ data: missed, end: found.output.end });
      if (found.output.folder) listener({ folder: found.output.folder });
      if (found.output.ended) listener({ exit: found.output.exit ?? null });
      else found.listeners.add(listener);
      return () => void found.listeners.delete(listener);
    },
    end: (id: string) => open.get(id)?.output.end ?? 0,
  };
}
