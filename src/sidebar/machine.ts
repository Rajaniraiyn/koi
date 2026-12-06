import { Fish, KeyRound, Laptop, Link, RotateCw, Terminal } from "nsh-icon-lucide";
import type { Host } from "../host";
import type { MachineEntry, MachineState } from "../sync/machine";
import { machineList, pairMachineAgain, reconnectMachine, signIn } from "../sync/machines";

export const kinds: Record<MachineEntry["kind"], { icon: string; label: string }> = {
  this: { icon: Laptop, label: "This machine" },
  koi: { icon: Fish, label: "Koi" },
  ssh: { icon: Terminal, label: "SSH" },
};

/** A theme token's name. */
export type Tone = "up" | "warn" | "destructive" | "faint";

export const kindOf = (host: Host): MachineEntry["kind"] => machineList().find((machine) => machine.id === host.id)?.kind ?? "koi";

export type MachineAction = { label: string; icon: string; run(machine: MachineEntry): unknown };

/** `text` is what a row shows: the status plus its action, e.g. `Offline · Reconnect`. */
export type MachineStatus = { status: string; text: string; tone: Tone; busy?: boolean; action?: MachineAction };

const reconnect: MachineAction = { label: "Reconnect", icon: RotateCw, run: reconnectMachine };
const pairAgain: MachineAction = { label: "Pair again", icon: Link, run: pairMachineAgain };
const signInAgain: MachineAction = { label: "Sign in", icon: KeyRound, run: signIn };

const line = (status: string, tone: Tone, action?: MachineAction, text = action ? `${status} · ${action.label}` : status): MachineStatus => ({ status, text, tone, action });
const busy = (status: string): MachineStatus => ({ ...line(status, "faint"), busy: true });

export const connected = (state: MachineState) => !!state.host && state.host.connected?.() !== false;

export function actionFor(state: MachineState): MachineStatus {
  if (state.signIn) return line("Needs sign-in", "warn", signInAgain, "Sign in");
  if (state.unpaired) return line("Not paired", "warn", pairAgain);
  if (connected(state)) return line("Connected", "up");
  if (state.host || state.error) return state.retrying ? busy("Reconnecting…") : line("Offline", "destructive", reconnect);
  return busy("Connecting…");
}

/** Runs the status action if any; a failure shows in the machine's state. */
export const act = (machine: MachineEntry) => void Promise.resolve(actionFor(machine.state).action?.run(machine)).catch(() => {});

/** A host as a reached machine entry, for previews and tests. */
export const entryOf = (host: Host, kind: MachineEntry["kind"] = "this"): MachineEntry => ({ id: host.id, kind, name: host.name, state: { host } });
