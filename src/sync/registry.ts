// Keeps and reaches the machines, each through its kind's transport. A lost connection is retried with backoff a bounded
// number of times (`reconnecting`, calls wait), then goes `offline` (calls fail) until a user action or resume retries.
// A Koi refusing its token is `unpaired`; an SSH machine needing a password or host key waits for `signIn`.
// A Koi kept under a route id takes its hello's id once reached, merging with any machine already kept under it; from
// then on only that install can refuse it. Another Koi answering at its address is a machine not there: retried.
import { computed, signal } from "nsh";
import { z } from "zod";
import type { Host } from "../host";
import { messageOf } from "../lib/errors";
import { persisted } from "../lib/persisted";
import { mismatched, refusal, refused } from ".";
import {
  type KoiMachine,
  type Machine,
  type MachineState,
  type MachineStore,
  machineSchema,
  type Reached,
  type ReachOptions,
  type MachineRoute,
  routeId,
  SignInRequired,
  type Transports,
} from "./machine";

/** Tries before a lost machine shows offline (about a minute of waits). */
const maxAttempts = 6;

/** 1 s doubling to 30 s, jittered between half and all of it. */
export const backoff = (attempt: number) => Math.min(30_000, 1000 * 2 ** Math.max(0, attempt - 1)) * (0.5 + Math.random() / 2);

/** A machine's name until its hello names it. */
export function routeName(route: MachineRoute): string {
  switch (route.via) {
    case "lan":
      return route.address;
    case "ssh":
      return route.target;
    case "here":
      return "This machine";
  }
}

/** `machine` plus the routes and token `other` (the same machine) adds. */
function merged(machine: Machine, other: Machine): Machine {
  if (machine.kind !== "koi" || other.kind !== "koi") return other;
  const known = new Set(machine.routes.map(routeId));
  const routes = [...machine.routes, ...other.routes.filter((route) => !known.has(routeId(route)))];
  return { ...machine, name: other.name, routes, token: other.token ?? machine.token };
}

type Entry = { id: string; reached?: Reached; attempt: number; timer?: ReturnType<typeof setTimeout>; reaching?: Promise<Host> };

export function createRegistry(options: {
  store: MachineStore;
  transports: Transports;
  /** Whether the network is up: without it, a lost machine is offline at once. */
  online?(): boolean;
  delay?(attempt: number): number;
  attempts?: number;
}) {
  const { store, transports, attempts = maxAttempts, delay = backoff, online = () => true } = options;
  const states = signal<Record<string, MachineState>>({});
  const restored = signal(false);
  const entries = new Map<string, Entry>();
  const update = (id: string, change: MachineState) => states.update((all) => ({ ...all, [id]: { ...all[id], ...change } }));
  const kept = (id: string) => store().find((machine) => machine.id === id);
  const live = (entry: Entry) => entries.get(entry.id) === entry;
  const connected = (entry?: Entry) => Boolean(entry?.reached) && (entry?.reached?.host.connection?.() ?? "connected") === "connected";
  function entryOf(id: string) {
    const known = entries.get(id);
    if (known) return known;
    const entry: Entry = { id, attempt: 0 };
    entries.set(id, entry);
    return entry;
  }
  function drop(entry: Entry) {
    clearTimeout(entry.timer);
    if (live(entry)) entries.delete(entry.id);
    const reached = entry.reached;
    entry.reached = undefined;
    reached?.close();
  }

  /** Writes `machine` into the kept list, merged with any under its id, replacing those under `replacing`. */
  async function keep(machine: Machine, replacing: string[] = []) {
    await loaded;
    const all = store();
    const existing = all.find((each) => each.id === machine.id);
    const next = existing ? merged(existing, machine) : machine;
    const rest = all.filter((each) => !replacing.includes(each.id) || each.id === machine.id);
    const list = existing ? rest.map((each) => (each.id === machine.id ? next : each)) : [...rest, next];
    if (JSON.stringify(list) !== JSON.stringify(all)) store.set(list);
  }

  function open(entry: Entry, machine: Machine, reach: ReachOptions, fresh: boolean): Promise<Reached> {
    const known = fresh ? undefined : entry.reached;
    if (known) return known.reconnect({ signIn: reach.signIn }).then(() => known);
    const withRetry = { ...reach, retry: () => retryQuietly(entry.id) };
    return machine.kind === "koi" ? transports.koi.reach(machine, withRetry) : transports.ssh.reach(machine, withRetry);
  }

  async function adopt(entry: Entry, machine: Machine, reached: Reached): Promise<Host> {
    if (!live(entry)) {
      if (reached !== entry.reached) reached.close();
      throw new Error(`${machine.name} was forgotten`);
    }
    if (reached !== entry.reached) {
      const before = entry.reached;
      entry.reached = reached;
      before?.close(); // the new connection replaces it
      reached.onClose(() => live(entry) && entry.reached === reached && schedule(entry.id));
    }
    clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.attempt = 0;
    const was = entry.id;
    const learned: Machine = machine.kind === "koi" ? { ...machine, id: reached.host.id, name: reached.host.name, token: reached.token ?? machine.token } : machine;
    const { id } = learned;
    const other = entries.get(id);
    if (id !== was && other && connected(other)) {
      // Already reached under its own id: keep that connection.
      drop(entry);
      states.update(({ [was]: _, ...rest }) => rest);
      await keep(learned, [was]);
      return other.reached?.host ?? reached.host;
    }
    if (id !== was) {
      if (other) drop(other);
      entries.delete(was);
      entry.id = id;
      entries.set(id, entry);
      states.update(({ [was]: _, ...rest }) => rest);
    }
    update(id, { host: reached.host, error: undefined, retrying: false, unpaired: false, signIn: undefined });
    await keep(learned, [was]);
    return reached.host;
  }

  /** One reach at a time; `fresh` forces a new connection whatever runs. */
  function reach(id: string, machine: Machine, options: ReachOptions = {}, fresh = false): Promise<Host> {
    const entry = entryOf(id);
    if (entry.reaching && !fresh) return entry.reaching;
    const reaching = open(entry, machine, options, fresh).then(
      (reached) => adopt(entry, machine, reached),
      (error: unknown) => {
        if (live(entry)) update(entry.id, { error: messageOf(error) });
        throw error;
      },
    );
    entry.reaching = reaching;
    const done = () => void (entry.reaching === reaching && (entry.reaching = undefined));
    reaching.then(done, done);
    return reaching;
  }

  function schedule(id: string) {
    const entry = entryOf(id);
    clearTimeout(entry.timer);
    entry.timer = undefined;
    const retrying = entry.attempt < attempts && online();
    entry.reached?.setRetrying(retrying);
    update(id, { retrying });
    if (retrying) entry.timer = setTimeout(() => ((entry.timer = undefined), void tryOnce(entry.id).catch(() => {})), delay(++entry.attempt)); // a failure schedules the next try itself
  }

  /** Reaches kept machine `id`; a failure schedules the next try unless the machine itself refused this device (unpaired, or awaiting sign-in). */
  async function tryOnce(id: string, options: ReachOptions = {}) {
    const machine = kept(id);
    if (!machine) throw new Error(`No machine ${id} is kept`);
    const entry = entryOf(id);
    // Never paired over the network: wait for a code rather than try.
    if (!options.secret && machine.kind === "koi" && !machine.token && machine.routes.every((route) => route.via === "lan")) {
      update(id, { unpaired: true, retrying: false });
      throw new Error(refusal);
    }
    try {
      return await reach(id, machine, options);
    } catch (error) {
      if (!live(entry)) throw error;
      if (refused(error)) {
        entry.attempt = 0;
        const reached = entry.reached;
        entry.reached = undefined;
        update(id, { host: undefined, unpaired: true, retrying: false });
        reached?.close();
      } else if (mismatched(error)) {
        // Another build of Koi: trying again changes nothing until one of them is updated; Reconnect tries once more.
        entry.attempt = 0;
        entry.reached?.setRetrying(false);
        update(id, { retrying: false });
      } else if (error instanceof SignInRequired) {
        entry.attempt = 0;
        entry.reached?.setRetrying(false);
        update(id, { signIn: {}, retrying: false });
      } else {
        if (options.signIn) update(id, { signIn: undefined });
        if (kept(id)) schedule(id);
      }
      throw error;
    }
  }

  function retryNow(id: string): Promise<Host> {
    if (!kept(id)) return Promise.reject(new Error(`No machine ${id} is kept`));
    const state = states()[id];
    if (state?.unpaired) return Promise.reject(new Error(state.error ?? `${id} no longer knows this device`));
    const entry = entryOf(id);
    clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.attempt = 0;
    if (entry.reached && connected(entry)) return Promise.resolve(entry.reached.host);
    entry.reached?.setRetrying(true);
    update(id, { retrying: true });
    return tryOnce(id);
  }

  /** A failed try is already in `states` (and scheduled again), so nobody else needs the rejection. */
  function retryQuietly(id: string) {
    retryNow(id).catch(() => {});
  }

  const showSignIn =
    (entry: Entry): ReachOptions["signIn"] =>
    (terminal) =>
      update(entry.id, { signIn: terminal ? { terminal } : undefined });

  /** Reaches an unkept `machine`: kept once reached, forgotten if it cannot be. */
  async function reachNew(machine: Machine, options: ReachOptions | ((entry: Entry) => ReachOptions)) {
    const entry = entryOf(machine.id);
    try {
      return await reach(machine.id, machine, typeof options === "function" ? options(entry) : options, true);
    } catch (error) {
      if (live(entry) && !kept(entry.id)) {
        drop(entry);
        states.update(({ [entry.id]: _, ...rest }) => rest);
      }
      throw error;
    }
  }

  // A machine reached before the kept ones load (a pairing link) joins them.
  const loaded: Promise<void> = store.loaded.then(() => {
    const made = states();
    restored.set(true);
    for (const { id } of store()) if (!made[id]) retryQuietly(id);
  });

  return {
    machines: store,
    states,
    restored,
    loaded,
    pair(route: MachineRoute, code: string): Promise<Host> {
      const machine: KoiMachine = { id: routeId(route), kind: "koi", name: routeName(route), routes: [route] };
      return reachNew(machine, { secret: code });
    },
    /** Reaches `machine` (no code needed), signing in if it must (shown in `states`), then keeps it. */
    add(machine: Machine, { signIn = true }: { signIn?: boolean } = {}): Promise<Host> {
      return reachNew(machine, (entry) => (signIn ? { signIn: showSignIn(entry) } : {}));
    },
    retryNow,
    /** Tries every unconnected machine not waiting for the user. */
    retryAll() {
      for (const { id } of store()) {
        const state = states()[id];
        if (!connected(entries.get(id)) && !state?.unpaired && !state?.signIn && !entries.get(id)?.reaching) retryQuietly(id);
      }
    },
    goneOffline() {
      for (const entry of entries.values()) {
        if (entry.timer === undefined) continue;
        entry.attempt = attempts;
        schedule(entry.id);
      }
    },
    async signIn(id: string): Promise<Host> {
      const entry = entryOf(id);
      await entry.reaching?.catch(() => {}); // only waits for it to settle; its failure is in `states`
      clearTimeout(entry.timer);
      entry.timer = undefined;
      entry.reached?.setRetrying(true);
      update(id, { retrying: true });
      return tryOnce(id, { signIn: showSignIn(entry) });
    },
    async forget(id: string) {
      const entry = entries.get(id);
      if (entry) drop(entry);
      states.update(({ [id]: _, ...rest }) => rest);
      await loaded;
      store.set(store().filter((machine) => machine.id !== id));
    },
  };
}

export function machineStore(): MachineStore {
  const machines = persisted("machines", [], z.array(machineSchema));
  return Object.assign(() => machines(), { set: machines.set, loaded: machines.loaded });
}

/** The web build's one machine, the Koi serving the page, always listed; only its token is kept ("web-token"). */
export function webMachineStore(address: string): MachineStore {
  const route: MachineRoute = { via: "lan", address };
  const token = persisted("web-token", "", z.string());
  const machines = computed((): Machine[] => [{ id: routeId(route), kind: "koi", name: address, routes: [route], ...(token() ? { token: token() } : {}) }]);
  const set = (next: Machine[]) => {
    const served = next.find((machine) => machine.kind === "koi" && machine.routes.some((each) => each.via === "lan" && each.address === address));
    token.set(served?.kind === "koi" ? (served.token ?? "") : "");
  };
  return Object.assign(() => machines(), { set, loaded: token.loaded });
}
