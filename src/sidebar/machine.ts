// What the app says of a machine, whichever place says it: its kind's mark, and the one status line its state gives
// with what the user can do about it (`actionFor`). The sidebar's rows and Settings' machine list both read this table,
// so a machine in any state looks and acts the same in each.
import { Fish, KeyRound, Laptop, Link, RotateCw, Terminal } from "nsh-icon-lucide";
import type { Host } from "../host";
import type { MachineEntry, MachineState } from "../sync/machine";
import { machineList, pairMachineAgain, reconnectMachine, signIn } from "../sync/machines";

/** A machine kind's mark and what it is called: this machine, a Koi, an SSH machine. */
export const kinds: Record<MachineEntry["kind"], { icon: string; label: string }> = {
  this: { icon: Laptop, label: "This machine" },
  koi: { icon: Fish, label: "Koi" },
  ssh: { icon: Terminal, label: "SSH" },
};

/** What a status looks like: a theme token's name (the dot before it in Settings). */
export type Tone = "up" | "warn" | "destructive" | "faint";

/** The kind of the machine whose host is `host`. */
export const kindOf = (host: Host): MachineEntry["kind"] => machineList().find((machine) => machine.id === host.id)?.kind ?? "koi";

/** What can be done about a machine's state: a press that sets it right. */
export type MachineAction = { label: string; icon: string; run(machine: MachineEntry): unknown };

/**
 * A machine's state as one line: `status` (Connected, Offline), the `text` a row shows (the status and its action,
 * `Offline · Reconnect`), whether it is `busy` (still being reached), and the `action` that helps, none when
 * connected or while it is being reached.
 */
export type MachineStatus = { status: string; text: string; tone: Tone; busy?: boolean; action?: MachineAction };

const reconnect: MachineAction = { label: "Reconnect", icon: RotateCw, run: reconnectMachine };
const pairAgain: MachineAction = { label: "Pair again", icon: Link, run: pairMachineAgain };
const signInAgain: MachineAction = { label: "Sign in", icon: KeyRound, run: signIn };

const line = (status: string, tone: Tone, action?: MachineAction, text = action ? `${status} · ${action.label}` : status): MachineStatus => ({ status, text, tone, action });
const busy = (status: string): MachineStatus => ({ ...line(status, "faint"), busy: true });

/** Whether the machine's host is reached and its connection up. */
export const connected = (state: MachineState) => !!state.host && state.host.connected?.() !== false;

/** The status line and the action of a machine in `state`, most urgent first: SSH asking to sign in, a Koi that forgot this device, then how far reaching it got. */
export function actionFor(state: MachineState): MachineStatus {
  if (state.signIn) return line("Needs sign-in", "warn", signInAgain, "Sign in");
  if (state.unpaired) return line("Not paired", "warn", pairAgain);
  if (connected(state)) return line("Connected", "up");
  // Reached before, or failed to be: still being tried again, or waiting to be.
  if (state.host || state.error) return state.retrying ? busy("Reconnecting…") : line("Offline", "destructive", reconnect);
  return busy("Connecting…");
}

/** Runs the action of `machine`'s status, if it has one; its failure shows in its state, not here. */
export const act = (machine: MachineEntry) => void Promise.resolve(actionFor(machine.state).action?.run(machine)).catch(() => {});

/** A host as a machine's entry, reached and listed as itself: what a preview or a test that has only a host lists. */
export const entryOf = (host: Host, kind: MachineEntry["kind"] = "this"): MachineEntry => ({ id: host.id, kind, name: host.name, state: { host } });
