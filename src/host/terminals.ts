// A machine's terminals: shells in its workspaces, each with the tail of its output for late subscribers, kept between
// launches (`TerminalKeeper`) so a terminal the app quit under comes back, as VS Code's do: a new shell in the folder
// the last one was in, below what that one printed.
import { generateId } from "ai";
import { mkdir, readdir, readFile, rename, rmdir, stat, unlink, writeFile } from "fs/promises";
import { z } from "zod";
import { beforeLeaving } from "../lib/persisted";
import type { Pty } from "../native/pty";

/** Output with its absolute ending offset in UTF-16 code units, working folder changes, and the exit status.
 * Older peers can send output without an offset. */
export type TerminalEvent = { data: string; end?: number } | { folder: string } | { exit: number | null };

const scrollbackLength = 64 * 1024;

/** A shell's output tail, and where it starts in all the shell wrote. */
export class Scrollback {
  exit?: number | null;
  ended = false;
  /** The folder the shell last said it is in. */
  folder?: string;

  /** A tail that goes on from `text`, which started at offset `start`. */
  constructor(
    private text = "",
    private start = 0,
  ) {}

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

/**
 * What is kept of a terminal for the next launch: its folder, its output's tail ending at offset `end`, and the session
 * whose panel it is in (it is archived with that session).
 */
export const keptTerminalSchema = z.object({ folder: z.string().optional(), end: z.number(), output: z.string(), session: z.string().optional() });
export type KeptTerminal = z.infer<typeof keptTerminalSchema>;

/** Where a host keeps its terminals between launches. */
export type TerminalKeeper = {
  load(id: string): Promise<KeptTerminal | undefined>;
  /** Every kept terminal, by id. */
  list(): Promise<[string, KeptTerminal][]>;
  save(id: string, kept: KeptTerminal): Promise<void>;
  remove(id: string): Promise<void>;
};

/** A kept terminal untouched this long (its panel lost some other way than being closed) is let go. */
const keptFor = 30 * 24 * 60 * 60 * 1000;

/** Where the app has no data folder (the web, headless tests), terminals are kept for this run only, by host. */
const keptInMemory = new Map<string, Map<string, KeptTerminal>>();
function memoryKeeper(scope: string): TerminalKeeper {
  const kept = keptInMemory.get(scope) ?? new Map<string, KeptTerminal>();
  keptInMemory.set(scope, kept);
  return {
    load: async (id) => kept.get(id),
    list: async () => [...kept],
    save: async (id, terminal) => void kept.set(id, terminal),
    remove: async (id) => void kept.delete(id),
  };
}

/**
 * The terminals of the host `scope` as kept in the app's data folder, a file each: written whole (to a temporary file,
 * then moved over the last), one write at a time per terminal.
 */
export function keptTerminals(scope: string): TerminalKeeper {
  if (!process.dataDir) return memoryKeeper(scope);
  const folder = `${process.dataDir}/terminals/${encodeURIComponent(scope)}`;
  const file = (id: string) => `${folder}/${id}.json`;
  let made: Promise<unknown> | undefined;
  const queue = new Map<string, Promise<void>>();
  const inTurn = (id: string, task: () => Promise<unknown>) => {
    const next = (queue.get(id) ?? Promise.resolve()).then(task).then(
      () => {},
      () => {},
    );
    queue.set(id, next);
    void next.then(() => queue.get(id) === next && queue.delete(id));
    return next;
  };
  void readdir(folder)
    .then((names) =>
      Promise.all(names.map(async (name) => {
        const path = `${folder}/${name}`;
        if (Date.now() - (await stat(path)).mtimeMs > keptFor) await unlink(path);
      })),
    )
    .catch(() => {});
  async function load(id: string) {
    await queue.get(id);
    const text = await readFile(file(id), "utf8").catch(() => undefined);
    if (text === undefined) return undefined;
    try {
      const parsed = keptTerminalSchema.safeParse(JSON.parse(text));
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  }
  return {
    load,
    async list() {
      const ids = (await readdir(folder).catch(() => [])).flatMap((name) => (name.endsWith(".json") ? [name.slice(0, -".json".length)] : []));
      return (await Promise.all(ids.map(async (id) => [id, await load(id)] as const))).flatMap(([id, kept]): [string, KeptTerminal][] => (kept ? [[id, kept]] : []));
    },
    save: (id, kept) =>
      inTurn(id, async () => {
        // Made once; tried again after it failed.
        made ??= mkdir(folder, { recursive: true }).catch((error: unknown) => {
          made = undefined;
          throw error;
        });
        await made;
        await writeFile(`${file(id)}.new`, JSON.stringify(kept));
        await rename(`${file(id)}.new`, file(id));
      }),
    remove: (id) => inTurn(id, () => unlink(file(id))),
  };
}

/** Every terminal kept for the host `scope` goes (a machine the user forgot). */
export async function forgetKeptTerminals(scope: string) {
  keptInMemory.delete(scope);
  if (!process.dataDir) return;
  const folder = `${process.dataDir}/terminals/${encodeURIComponent(scope)}`;
  for (const name of await readdir(folder).catch(() => [])) await unlink(`${folder}/${name}`).catch(() => {});
  await rmdir(folder).catch(() => {});
}

/** How long new output waits before its terminal is kept: a burst is one write. */
const keepDelay = 1000;

/** What a host's id of a terminal may be: it names a file. */
const validId = (id: string) => /^[\w-]{1,64}$/.test(id);

/**
 * What a shell started over an earlier one's output writes first: whatever that one left set ends (a sequence cut
 * short, the alternate screen of a full-screen program, colors, a hidden cursor, bracketed paste), and a quiet rule says
 * where the new one begins. (Not the scroll region: resetting it moves the cursor home, over the output.)
 */
const divider = (label: string) => `\x1b\\\x1b[0m\x1b[?1049l\x1b[?25h\x1b[?7h\x1b[?1l\x1b[?2004l\r\n\x1b[2m── ${label} ──\x1b[0m\r\n`;

type Entry = { pty: Pty; output: Scrollback; listeners: Set<(event: TerminalEvent) => void>; keeping?: ReturnType<typeof setTimeout>; session?: string };

const keptOf = ({ output, session }: Entry): KeptTerminal => ({ folder: output.folder, end: output.end, output: output.since(), session });

const broadcast = ({ listeners }: Entry, event: TerminalEvent) => {
  for (const listener of listeners) listener(event);
};

export function terminals(spawn: (cwd: string, cols: number, rows: number) => Promise<Pty>, keeper?: TerminalKeeper) {
  const open = new Map<string, Entry>();
  const starting = new Map<string, Promise<string>>();
  /** Terminals closed while they started: their shell ends as it starts. */
  const cancelled = new Set<string>();
  const entry = (id: string) => {
    const found = open.get(id);
    if (!found) throw new Error("That terminal is closed");
    return found;
  };

  function keep(id: string, kept: Entry) {
    if (!keeper || kept.keeping) return;
    kept.keeping = setTimeout(() => keepNow(id, kept), keepDelay);
  }
  function keepNow(id: string, kept: Entry) {
    clearTimeout(kept.keeping);
    kept.keeping = undefined;
    if (open.get(id) !== kept) return;
    return keeper?.save(id, keptOf(kept));
  }
  if (keeper) beforeLeaving(async () => void (await Promise.all([...open].filter(([, each]) => each.keeping).map(([id, each]) => keepNow(id, each)))));

  /** Follows the shell `running` has now: its output goes on from what `running` holds. */
  function follow(id: string, running: Entry) {
    const { pty } = running;
    pty.onData((data) => {
      if (running.pty !== pty) return;
      running.output.add(data);
      broadcast(running, { data, end: running.output.end });
      keep(id, running);
      // A shell says where it is (OSC 7) in its output, so a change shows after some.
      const folder = pty.folder?.();
      if (!folder || folder === running.output.folder) return;
      running.output.folder = folder;
      broadcast(running, { folder });
    });
    pty.onExit((code) => {
      if (running.pty !== pty) return;
      running.output.exit = code;
      running.output.ended = true;
      broadcast(running, { exit: code });
    });
  }

  /** A shell for `id` in `folder`, else (gone, or not granted now) in `cwd`; ended at once if `id` closed meanwhile. */
  async function spawnFor(id: string, folder: string | undefined, cwd: string, cols: number, rows: number) {
    const pty = await (folder && folder !== cwd ? spawn(folder, cols, rows).catch(() => spawn(cwd, cols, rows)) : spawn(cwd, cols, rows));
    if (!cancelled.has(id)) return pty;
    pty.kill();
    throw new Error("That terminal is closed");
  }

  async function start(id: string, cwd: string, cols: number, rows: number, session?: string) {
    const ended = open.get(id);
    if (ended) {
      // Restarted: below its own output, in its folder.
      ended.pty = await spawnFor(id, ended.output.folder, cwd, cols, rows);
      ended.output.ended = false;
      ended.output.exit = undefined;
      const restarted = divider("Restarted");
      ended.output.add(restarted);
      broadcast(ended, { data: restarted, end: ended.output.end });
      follow(id, ended);
      return id;
    }
    // An earlier launch's: below its output, in its folder.
    const kept = await keeper?.load(id);
    const pty = await spawnFor(id, kept?.folder, cwd, cols, rows);
    const output = kept ? new Scrollback(kept.output + divider("Session restored"), kept.end - kept.output.length) : new Scrollback();
    output.folder = kept?.folder;
    const made: Entry = { pty, output, listeners: new Set(), session: session ?? kept?.session };
    open.set(id, made);
    follow(id, made);
    if (kept) keep(id, made);
    return id;
  }

  /** Ends the terminal's shell (as it starts, if it is starting) and forgets it, the kept one too. */
  function close(id: string) {
    if (starting.has(id)) cancelled.add(id);
    const closing = open.get(id);
    open.delete(id);
    void keeper?.remove(id);
    if (!closing) return;
    clearTimeout(closing.keeping);
    closing.pty.kill();
    if (!closing.output.ended) broadcast(closing, { exit: null });
    closing.listeners.clear();
  }

  return {
    /**
     * The shell `id` names (a new id without one): running, as it is (resized to `cols` × `rows`); ended, or an
     * earlier launch's, or unknown, a new shell in the folder it was last in (else `cwd`) below what it printed. Shown in
     * `session`'s panels, it is archived with that session.
     */
    open(cwd: string, cols: number, rows: number, id = generateId(), session?: string): Promise<string> {
      if (!validId(id)) return Promise.reject(new Error("That is no terminal's id"));
      const running = open.get(id);
      if (running && session) running.session = session;
      if (running && !running.output.ended) {
        running.pty.resize(cols, rows);
        return Promise.resolve(id);
      }
      const already = starting.get(id);
      if (already) return already;
      const started = start(id, cwd, cols, rows, session).finally(() => {
        starting.delete(id);
        cancelled.delete(id);
      });
      starting.set(id, started);
      return started;
    },
    write: (id: string, data: string) => entry(id).pty.write(data),
    resize: (id: string, cols: number, rows: number) => entry(id).pty.resize(cols, rows),
    close,
    /** Calls `listener` with the output after offset `from` and the folder, then live output, folders and the exit (an
     * ended one's at once, and a restarted one's output after it); a closed terminal gets an exit at once. Returns the
     * unsubscribe. */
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
      found.listeners.add(listener);
      return () => void found.listeners.delete(listener);
    },
    end: (id: string) => open.get(id)?.output.end ?? 0,
    /**
     * Takes the terminals of `session` out for its archive: each running one's shell ends, and what each kept (its
     * folder and tail) is answered by id and kept here no more. `restore` puts them back.
     */
    async archive(session: string): Promise<Record<string, KeptTerminal>> {
      const taken: Record<string, KeptTerminal> = {};
      for (const [id, running] of [...open]) {
        if (running.session !== session) continue;
        taken[id] = keptOf(running);
        close(id);
      }
      for (const [id, kept] of (await keeper?.list()) ?? []) {
        if (kept.session !== session || taken[id]) continue;
        taken[id] = kept;
        await keeper?.remove(id);
      }
      return taken;
    },
    /** Keeps an unarchived session's terminals again: each comes back below its tail when its panel opens it. */
    restore: (kept: Record<string, KeptTerminal>) => Promise.all(Object.entries(kept).map(([id, terminal]) => keeper?.save(id, terminal))),
  };
}
