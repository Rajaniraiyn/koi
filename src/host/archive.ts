// Archiving a session: it leaves the sidebar for the Archived view and keeps everything, its cold data compressed. Its
// transcript and its terminals' tails become one blob in the session database (`SessionStore.archive`); its agent's own
// record is archived too where the runtime keeps one (Codex's threads); an isolated checkout it ran in is removed when
// clean and kept, flagged, when it holds work. Unarchiving restores the transcript and the tails exactly.
import { effect, untracked } from "nsh";
import { z } from "zod";
import { busy, type SessionInfo } from "./sessions";
import type { HostStorage } from "./storage";
import { keptTerminalSchema, type KeptTerminal } from "./terminals";
import type { Worktrees } from "./worktree";

const extraSchema = z.object({ terminals: z.record(z.string(), keptTerminalSchema) });

type Deps = {
  storage: HostStorage;
  sessions: {
    list(): SessionInfo[];
    info(id: string): SessionInfo | undefined;
    archive(id: string, extra: string): Promise<void>;
    unarchive(id: string): Promise<string>;
  };
  shells: { archive(session: string): Promise<Record<string, KeptTerminal>>; restore(kept: Record<string, KeptTerminal>): Promise<unknown> };
  worktrees: Pick<Worktrees, "info" | "remove" | "keep">;
};

/** How often the auto-archive rule looks for idle sessions while it is on. */
const ruleEvery = 60 * 60 * 1000;
const day = 24 * 60 * 60 * 1000;

export function createArchive({ storage, sessions, shells, worktrees }: Deps) {
  /** "Archive idle sessions": after this many days without activity; 0, the default, is off. */
  const autoDays = storage.persisted("auto-archive-days", 0, z.number().int().min(0));

  /** The isolated checkout `session` ran in, if no other live session uses it: removed when clean, else kept and flagged. */
  async function settleCheckout({ id, workspace }: SessionInfo) {
    if (sessions.list().some((other) => other.id !== id && other.archived === undefined && other.workspace === workspace)) return;
    const checkout = await worktrees.info(workspace);
    if (!checkout) return;
    if (checkout.state === "clean") await worktrees.remove(workspace);
    else if (checkout.state === "dirty") await worktrees.keep(workspace, "session archived with changes", checkout.summary ?? "has changes");
  }

  async function archive(id: string) {
    const session = sessions.info(id);
    if (!session || session.archived !== undefined) return;
    // Asked before its shells end for the archive.
    if (busy(session.status) || session.background) throw new Error("Stop the session's turn before archiving it");
    const terminals = await shells.archive(id);
    try {
      await sessions.archive(id, JSON.stringify({ terminals }));
    } catch (error) {
      // Not archived: the tails stay kept as they were.
      await shells.restore(terminals);
      throw error;
    }
    await settleCheckout(session).catch((error) => console.error("Could not settle an archived session's checkout:", error));
  }

  async function unarchive(id: string) {
    const extra = await sessions.unarchive(id);
    const parsed = extraSchema.safeParse(extra ? JSON.parse(extra) : undefined);
    if (parsed.success) await shells.restore(parsed.data.terminals);
  }

  /** Sessions idle (no turn, nothing asked, nothing queued, nothing running in the background) since before `days` ago. */
  const idleFor = (days: number) => {
    const before = Date.now() - days * day;
    return sessions.list().filter((session) => session.archived === undefined && session.updated < before && !busy(session.status) && !session.waiting && !session.background && !session.queue.length);
  };
  async function applyRule() {
    const days = autoDays();
    if (!days) return;
    for (const session of idleFor(days)) await archive(session.id).catch((error) => console.error("Could not auto-archive a session:", error));
  }
  // Follows the setting alone: the rule reads every session, which must not rerun it on each session's change.
  effect(() => {
    if (!autoDays()) return;
    untracked(() => void applyRule());
    const timer = setInterval(() => void applyRule(), ruleEvery);
    return () => clearInterval(timer);
  });

  return {
    archive,
    unarchive,
    /** Runs the auto-archive rule now (once the host's sessions are in). */
    applyRule,
    autoArchive: { days: (): number => autoDays(), setDays: (days: number) => autoDays.set(Math.max(0, Math.round(days))), loaded: autoDays.loaded },
  };
}
