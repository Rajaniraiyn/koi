// NSH workaround: `ToastManager` has no next deadline, so an app polls it.
// Ledger: "`ToastManager` has no next deadline, so an app polls it" (nsh-upstream.md). Upstream: #5482, filed 2026-12-10
// (issue only: a new method on a public API); the maintainers confirmed it and kept it open for API review (a
// `nextDeadline(paused)` on `ToastManager`, or `ToastStack` owning the timing). Drop on the NSH release that has it:
// delete this file and have `ui/toast.tsx` wait on the manager's deadline.
import type { ToastManager } from "nsh/base";

/**
 * The manager's phases (entering, shown, leaving) end at moments it does not report, so they are kept here beside it,
 * from the durations it is given: one timeout waits for the earliest and advances the manager then. No toast, no timer;
 * nothing on screen counts down, so nothing animates per frame. `changed` runs when the manager's entries changed.
 */
export function mirrorToastPhases(manager: ToastManager, motion: { duration: number; exitDuration: number }, changed: () => void) {
  /** The stack is open (hovered, focused): shown toasts' timeouts stand still. */
  let paused = false;
  /** Each mounted toast's next phase change: `due` (ms, `performance.now()`), or, shown while paused, the time it has `left`. */
  const phases = new Map<string, { timeout: number; due: number; left?: number }>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Waits for the earliest phase change, or for nothing when none is due. */
  function arm() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const due = Math.min(...[...phases.values()].map((phase) => phase.due));
    // A moment the manager has not reached yet (its clock a hair behind) is looked at again a frame on.
    if (Number.isFinite(due)) timer = setTimeout(step, Math.max(due - performance.now(), 16));
  }

  /** Brings the manager to now and the phases with it. */
  function step() {
    const now = performance.now();
    const { changed: moved, presented, ending, removed } = manager.advance(paused);
    for (const id of presented) {
      const phase = phases.get(id);
      if (phase) Object.assign(phase, paused ? { due: Infinity, left: phase.timeout } : { due: now + phase.timeout });
    }
    for (const id of ending) phases.set(id, { timeout: 0, due: now + motion.exitDuration });
    for (const { id } of removed) phases.delete(id);
    if (moved) changed();
    arm();
  }

  return {
    /** The toast `id` was pushed to the manager with `timeout` (ms it shows for, once presented). */
    pushed(id: string, timeout: number) {
      phases.set(id, { timeout, due: performance.now() + motion.duration });
      changed();
      arm();
    },
    /** Dismisses the toast `id`: it leaves on the manager's exit duration. */
    dismiss(id: string) {
      if (manager.dismiss(id)) phases.set(id, { timeout: 0, due: performance.now() + motion.exitDuration });
      changed();
      arm();
    },
    /** Opening the stack holds the shown toasts' timeouts where they are; closing it lets them run on. */
    pause(expanded: boolean) {
      if (expanded === paused) return;
      step();
      paused = expanded;
      const now = performance.now();
      const shown = new Set(manager.entries().filter((entry) => entry.status === "present").map((entry) => entry.id));
      for (const [id, phase] of phases) {
        if (!shown.has(id) || !Number.isFinite(phase.timeout)) continue;
        if (expanded) Object.assign(phase, { left: phase.due - now, due: Infinity });
        else Object.assign(phase, { due: now + (phase.left ?? phase.timeout), left: undefined });
      }
      arm();
    },
    /** Stops waiting (the stack's owner went). */
    stop() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
