// The machines a device drives, kept and reached: each through its kind's transport (`Transports`), keyed by its id.
//
// A lost connection is tried again after a jittered wait doubling from a second (`backoff`), a bounded number of
// times: meanwhile the machine's host is `reconnecting` and what is sent waits for it; once the tries run out it is
// `offline` and what is sent fails at once, until the user (or the app coming back, the network returning, the machine
// waking) tries again. Two refusals stop the tries until the user acts: a Koi that refuses its token (it forgot this
// device) is `unpaired`, listed and waiting for a new code (`pair`) or to be forgotten; an SSH machine that asks for a
// password, a passphrase or a host key needs the user to sign in (`signIn`).
//
// A Koi is known by the id its hello gives: one kept under another (a pairing older Kois kept, known by its address)
// takes its own id once reached, merging with the machine already kept under it, so the same Koi over several routes
// is one machine.
import { signal, Storage } from "nsh";
import { z } from "zod";
import type { Host } from "../host";
import { messageOf } from "../lib/errors";
import { persisted } from "../lib/persisted";
import { refusal, refused } from ".";
import {
  fromPairings,
  type KoiMachine,
  type Machine,
  type MachineState,
  type MachineStore,
  machineSchema,
  pairingsSchema,
  type Reached,
  type ReachOptions,
  type Route,
  SignInRequired,
  type Transports,
} from "./machine";

/** How many times a lost machine is tried again before it shows offline (about a minute of waits). */
const maxAttempts = 6;

/** The delay before the next try: 1 s doubling to 30 s, between half and all of it. */
export const backoff = (attempt: number) => Math.min(30_000, 1000 * 2 ** Math.max(0, attempt - 1)) * (0.5 + Math.random() / 2);

/** The id a Koi is kept under until its hello names it: where it is. */
export const routeId = (route: Route) => (route.via === "lan" ? `lan:${route.address}` : route.via === "ssh" ? `koi-ssh:${route.target}` : "here");
/** Where a route goes, as a machine is named until its hello names it: an address, an SSH target, or here. */
export const routeName = (route: Route) => (route.via === "lan" ? route.address : route.via === "ssh" ? route.target : "This machine");

/** `machine` with what `other` (the same machine, reached another way) adds: its routes, and its token when it has one. */
function merged(machine: Machine, other: Machine): Machine {
  if (machine.kind !== "koi" || other.kind !== "koi") return other;
  const key = (route: Route) => JSON.stringify(route);
  const routes = [...machine.routes, ...other.routes.filter((route) => !machine.routes.some((kept) => key(kept) === key(route)))];
  return { ...machine, name: other.name, routes, token: other.token ?? machine.token };
}

/** One machine as the registry works it: its connection once reached, its tries, and the reach under way. */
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
  /** Whether the kept machines have loaded (and are being reached). */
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
  /** Drops `entry`: its tries stop and its connection closes. */
  function drop(entry: Entry) {
    clearTimeout(entry.timer);
    if (live(entry)) entries.delete(entry.id);
    const reached = entry.reached;
    entry.reached = undefined;
    reached?.close();
  }

  /** Writes `machine` into the kept list, merged with the one kept under its id, in place of those under `replacing`. */
  async function keep(machine: Machine, replacing: string[] = []) {
    await loaded;
    const all = store();
    const existing = all.find((each) => each.id === machine.id);
    const next = existing ? merged(existing, machine) : machine;
    const rest = all.filter((each) => !replacing.includes(each.id) || each.id === machine.id);
    const list = existing ? rest.map((each) => (each.id === machine.id ? next : each)) : [...rest, next];
    if (JSON.stringify(list) !== JSON.stringify(all)) store.set(list);
  }

  /** Takes up the connection `entry` had again, else reaches `machine` afresh through its kind's transport. */
  function open(entry: Entry, machine: Machine, reach: ReachOptions, fresh: boolean): Promise<Reached> {
    const known = fresh ? undefined : entry.reached;
    if (known) return known.reconnect({ signIn: reach.signIn }).then(() => known);
    const withRetry = { ...reach, retry: () => void retryNow(entry.id).catch(() => {}) };
    return machine.kind === "koi" ? transports.koi.reach(machine, withRetry) : transports.ssh.reach(machine, withRetry);
  }

  /** `reached` is where `entry`'s machine is now: kept under the id it gave, its state connected. */
  async function adopt(entry: Entry, machine: Machine, reached: Reached): Promise<Host> {
    if (!live(entry)) {
      if (reached !== entry.reached) reached.close();
      throw new Error(`${machine.name} was forgotten`);
    }
    if (reached !== entry.reached) {
      const before = entry.reached;
      entry.reached = reached;
      before?.close(); // paired again: the new connection replaces it
      reached.onClose(() => live(entry) && entry.reached === reached && schedule(entry.id));
    }
    clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.attempt = 0;
    const was = entry.id;
    // A Koi is kept as its hello names it, with the token it gave when it gave one; an SSH machine as it was added.
    const learned: Machine = machine.kind === "koi" ? { ...machine, id: reached.host.id, name: reached.host.name, token: reached.token ?? machine.token } : machine;
    const { id } = learned;
    const other = entries.get(id);
    if (id !== was && other && connected(other)) {
      // The same Koi, already reached under its own id: it stays the one connection.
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

  /** Reaches `machine` as `id`: one reach at a time (`fresh`: a new connection, as pairing makes, whatever runs). */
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

  /** The next try after a lost connection or a failed try, until they run out: then it is offline. */
  function schedule(id: string) {
    const entry = entryOf(id);
    clearTimeout(entry.timer);
    entry.timer = undefined;
    const retrying = entry.attempt < attempts && online();
    entry.reached?.setRetrying(retrying);
    update(id, { retrying });
    if (retrying) entry.timer = setTimeout(() => ((entry.timer = undefined), void tryOnce(entry.id).catch(() => {})), delay(++entry.attempt));
  }

  /**
   * Reaches kept machine `id`; a failure schedules the next try, unless the machine refused this device: a Koi that
   * refused its token is unpaired, an SSH machine that wants a sign-in waits for one.
   */
  async function tryOnce(id: string, options: ReachOptions = {}) {
    const machine = kept(id);
    if (!machine) throw new Error(`No machine ${id} is kept`);
    const entry = entryOf(id);
    // A Koi reached only over its network admits this device by the token it gave: without one (never paired), it
    // waits for a code rather than being tried.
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

  /** Tries machine `id` again now, with a fresh round of tries after it. */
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

  /** The sign-in `entry`'s machine shows (`states[id].signIn`), with the terminal ssh asks in while one runs. */
  const showSignIn =
    (entry: Entry): ReachOptions["signIn"] =>
    (terminal) =>
      update(entry.id, { signIn: terminal ? { terminal } : undefined });

  /** Reaches `machine`, not kept yet, afresh: kept once reached; one that cannot be is forgotten again. */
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

  // The kept machines load once; a machine reached before they did (a pairing link that launched the app) joins them,
  // never drops them.
  const loaded: Promise<void> = store.loaded.then(() => {
    const made = states();
    restored.set(true);
    for (const { id } of store()) if (!made[id]) retryNow(id).catch(() => {});
  });

  return {
    machines: store,
    states,
    restored,
    loaded,
    /** Pairs with the Koi at `route` with the code it shows: kept under its own id, with the token it gave this device. */
    pair(route: Route, code: string): Promise<Host> {
      const machine: KoiMachine = { id: routeId(route), kind: "koi", name: routeName(route), routes: [route] };
      return reachNew(machine, { secret: code });
    },
    /**
     * Adds `machine` (an SSH machine, or a Koi over SSH, which needs no code): reached once, signing in if it must
     * (`signIn`, the default: the sign-in shows in `states`), then kept. One that cannot be reached is not kept.
     */
    add(machine: Machine, { signIn = true }: { signIn?: boolean } = {}): Promise<Host> {
      return reachNew(machine, (entry) => (signIn ? { signIn: showSignIn(entry) } : {}));
    },
    retryNow,
    /** Tries every machine not connected now (but those waiting for the user): the app came back, the network returned, or the machine woke. */
    retryAll() {
      for (const { id } of store()) {
        const state = states()[id];
        if (!connected(entries.get(id)) && !state?.unpaired && !state?.signIn && !entries.get(id)?.reaching) retryNow(id).catch(() => {});
      }
    },
    /** Every machine still waiting for a try is offline now: the network went. */
    goneOffline() {
      for (const entry of entries.values()) {
        if (entry.timer === undefined) continue;
        entry.attempt = attempts;
        schedule(entry.id);
      }
    },
    /** Reaches machine `id` again, letting the user sign in: the terminal ssh asks in shows in `states[id].signIn` meanwhile. */
    async signIn(id: string): Promise<Host> {
      const entry = entryOf(id);
      await entry.reaching?.catch(() => {});
      clearTimeout(entry.timer);
      entry.timer = undefined;
      entry.reached?.setRetrying(true);
      update(id, { retrying: true });
      return tryOnce(id, { signIn: showSignIn(entry) });
    },
    /** Forgets machine `id`: it is no longer kept, listed or reached. */
    async forget(id: string) {
      const entry = entries.get(id);
      if (entry) drop(entry);
      states.update(({ [id]: _, ...rest }) => rest);
      await loaded;
      store.set(store().filter((machine) => machine.id !== id));
    },
  };
}
export type Registry = ReturnType<typeof createRegistry>;

/**
 * The machines kept on this device ("machines"). The first launch that keeps them starts from the pairings an older Koi
 * kept ("pairings", each a Koi known by its address until its hello names it), which stay as they were for that Koi.
 */
export function machineStore(): MachineStore {
  const machines = persisted("machines", [], z.array(machineSchema));
  const legacy = persisted("pairings", [], pairingsSchema);
  const loaded = Promise.all([machines.loaded, legacy.loaded, Storage.getItem("machines").catch(() => null)]).then(([, , saved]) => {
    if (saved === null && !machines().length && legacy().length) machines.set(fromPairings(legacy()));
  });
  return Object.assign(() => machines(), { set: machines.set, loaded });
}

/**
 * The web build's one machine: the Koi serving the page, at `address` (koi-lan there), always listed. Only its token is
 * kept ("web-token"): without one it is unpaired (it asks for the code that Koi shows); paired, it is reached with the
 * lasting token it gave.
 */
export function webMachineStore(address: string): MachineStore {
  const route: Route = { via: "lan", address };
  const page = (token?: string): Machine => ({ id: routeId(route), kind: "koi", name: address, routes: [route], ...(token ? { token } : {}) });
  const machines = signal<Machine[]>([page()]);
  const loaded = Storage.getItem("web-token").then(
    (token) => void (token && machines.update((now) => (now.some((machine) => machine.kind === "koi" && machine.token) ? now : [page(token)]))),
    () => {},
  );
  const set = (next: Machine[]) => {
    machines.set(next.length ? next : [page()]);
    const token = next.flatMap((machine) => (machine.kind === "koi" && machine.routes.some((each) => each.via === "lan" && each.address === address) ? [machine.token] : []))[0];
    void (token ? Storage.setItem("web-token", token) : Storage.removeItem("web-token")).catch(() => {});
  };
  return Object.assign(() => machines(), { set, loaded });
}
