// The machines this app drives, wired: this machine first, then every machine kept (registry.ts), each reached through
// its kind's transport. Nothing here is a special case; each is a composition of the same primitives:
// - this machine: its host in-process over `localSystem`, served to devices on the network (`listen`); or, when another
//   Koi here already runs its agents (it holds the instance lock), that Koi as a Koi machine on this machine's own
//   loopback (route `here`, with the secret its rendezvous holds), listed as this machine and never kept;
// - another Koi: mirrored over a route: koi-lan at an address (`lan`: the network, a Tailscale address), or on an SSH
//   machine's loopback through its link (`ssh`);
// - an SSH machine: a host here over that machine's `sshSystem`;
// - the web build: the Koi serving the page, the one machine its store lists, asking for a code until it has a token.
import { LanServer } from "koi-lan";
import { effect, lifecycle, network, platform, signal, UrlScheme, untracked, wakeCount } from "nsh";
import { homedir } from "os";
import { pairingDialog } from "../app/nav";
import { createHost, type Host } from "../host";
import { thisHost } from "../host/storage";
import { messageOf } from "../lib/errors";
import { runsAgents, web } from "../lib/platform";
import { sshTargets as configuredTargets } from "../ssh/config";
import { koiRoute, probeKoi, sshTransport } from "../ssh/transport";
import { notify } from "../ui/toast";
import { type Machine, type MachineEntry, type MachineState, type MachineStore, type Route, type SshMode, sshId } from "./machine";
import { createRegistry, machineStore, routeId, routeName, webMachineStore } from "./registry";
import { defaultPort, listen } from "./server";
import { koiTransport, lanRoute } from "./transports";

const thisName = `${homedir().split("/").pop()} on ${platform.name}`;

/** Another Koi on this machine holds the instance lock (and runs its agents): this one drives that one. */
const anotherHere = runsAgents && LanServer.running(process.dataDir) !== null;

/** This machine's agents, in-process, unless another Koi here runs them. */
export const local = runsAgents && !anotherHere ? createHost(thisHost, thisName) : undefined;

/** Where phones and browsers pair with this desktop, once it listens. */
const own = local ? listen(local) : undefined;

const isHere = (machine: Machine) => machine.kind === "koi" && machine.routes.some((route) => route.via === "here");

/** `store`, with this machine's other Koi listed first and never kept (its id is learned like any Koi's). */
function withAnotherHere(store: MachineStore): MachineStore {
  const here = signal<Machine[]>([{ id: routeId({ via: "here" }), kind: "koi", name: thisName, routes: [{ via: "here" }] }]);
  const set = (next: Machine[]) => (here.set(next.filter(isHere)), store.set(next.filter((machine) => !isHere(machine))));
  return Object.assign(() => [...here(), ...store()], { set, loaded: store.loaded });
}

/** On the web, the Koi serving the page (the app runs in a frame of its own: `location` is not the page's). */
const page = web ? `${URL.parse(UrlScheme.url() ?? "")?.hostname || "localhost"}:${defaultPort}` : undefined;
const kept = page ? webMachineStore(page) : machineStore();

const registry = createRegistry({
  store: anotherHere ? withAnotherHere(kept) : kept,
  transports: {
    koi: koiTransport({
      lan: lanRoute,
      ssh: koiRoute,
      async here() {
        const rendezvous = LanServer.rendezvous();
        if (!rendezvous) throw new Error("The Koi running on this machine hasn't said where it is yet");
        return { channel: await lanRoute(`127.0.0.1:${rendezvous.port}`), secret: rendezvous.secret };
      },
    }),
    ssh: sshTransport(),
  },
  online: () => network().online,
});

/** Machines being added: listed (an SSH sign-in shows on them) until kept or given up. */
const adding = signal<{ machine: Machine; state?: MachineState }[]>([]);
const whileAdding = async <T>(machine: Machine, work: (show: (state: MachineState) => void) => Promise<T>) => {
  const entry = { machine };
  const show = (state: MachineState) => adding.update((all) => all.map((each) => (each.machine === machine ? { machine, state } : each)));
  adding.update((all) => [...all, entry]);
  try {
    return await work(show);
  } finally {
    adding.update((all) => all.filter((each) => each.machine !== machine));
  }
};

/** Where a machine is, for its row's detail: a Koi's first address or SSH target, an SSH machine's target. */
const whereOf = (machine: Machine) => (machine.kind === "ssh" ? machine.target : machine.routes.flatMap((route: Route) => (route.via === "here" ? [] : [routeName(route)]))[0]);

/** Every machine this device drives: this one first, then those kept, then those being added. */
export function machineList(): MachineEntry[] {
  const states = registry.states();
  const listed = [...registry.machines().map((machine) => ({ machine, state: states[machine.id] })), ...adding()];
  const seen = new Set<string>();
  const entries = listed.flatMap(({ machine, state = states[machine.id] ?? {} }): MachineEntry[] => {
    if (seen.has(machine.id)) return [];
    seen.add(machine.id);
    return [{ id: machine.id, kind: isHere(machine) ? "this" : machine.kind, name: state.host?.name ?? machine.name, where: whereOf(machine), state }];
  });
  return local ? [{ id: local.id, kind: "this", name: local.name, state: { host: local } }, ...entries] : entries;
}

/** Whether the kept machines have loaded (and are being reached): before, none shows as unpaired. */
export const restored = () => registry.restored();

/** Every machine reachable now: this one first. */
export const hosts = (): Host[] => machineList().flatMap(({ state }) => (state.host ? [state.host] : []));
export const hostById = (id: string) => hosts().find((host) => host.id === id);

/** How phones pair now with this desktop, or (in its own browser, or a second Koi here) with the Koi this one drives. */
export const pairing = () => own?.pairing() ?? hosts().map((host) => host.pairing?.()).find(Boolean);

/** Pairs with the Koi at `address` (`ip:port`), shown with its code on that desktop. */
export const pair = (address: string, code: string) => registry.pair({ via: "lan", address }, code.trim());

/** A failed pairing: the Add machine dialog opens with what it carried, and why it failed. */
export const pairingLinkFailure = signal<{ address: string; code: string; error: string }>();

// A pairing link (`koi://pair?address=…&code=…`), as a phone's camera opens it from the desktop's QR code: it says
// whether it worked, and when not, the Add machine dialog opens with the link's address and code, to fix or try again.
UrlScheme.on("open", ({ url }) => {
  const link = new URL(url);
  const address = link.searchParams.get("address");
  const code = link.searchParams.get("code");
  if (link.host !== "pair" || !address || !code) return;
  pair(address, code).then(
    (host) => notify(`Connected to ${host.name}`),
    (error: unknown) => {
      pairingLinkFailure.set({ address, code, error: messageOf(error) });
      pairingDialog.set("connect");
    },
  );
});

/** Tries `machine` again now. */
export const reconnectMachine = (machine: Pick<MachineEntry, "id">): Promise<Host> => registry.retryNow(machine.id);
/** Forgets machine `id`: it is no longer listed or reached. */
export const forgetMachine = (id: string) => registry.forget(id);
/** `machine` (an SSH machine, or a Koi over SSH) asks the user to sign in: reached again, ssh asking in a terminal the sign-in sheet shows. */
export const signIn = (machine: Pick<MachineEntry, "id">): Promise<Host> => registry.signIn(machine.id);

/** `machine` (a Koi that forgot this device) asks for a new code: the Add machine dialog opens with its address (on the web, the page's code prompt). */
export function pairMachineAgain(machine: Pick<MachineEntry, "kind" | "where">) {
  if (machine.kind === "koi" && machine.where && !web)
    pairingLinkFailure.set({ address: machine.where, code: "", error: "That machine no longer knows this device. Enter the code it shows to pair again." });
  pairingDialog.set("connect");
}

/** The SSH destinations the user named in `~/.ssh/config` (its `Host`s without patterns), for the Add machine dialog. */
export const sshTargets = (): Promise<string[]> => configuredTargets();

/** Whether Koi runs on `target` (its rendezvous is there): the Add machine dialog offers it first. A sign-in ssh asks for shows on the machine being added. */
export const probeSsh = (target: string): Promise<{ koi: boolean }> =>
  whileAdding({ id: sshId(target), kind: "ssh", name: target, target }, async (show) => ({
    koi: await probeKoi(target, { signIn: (terminal) => show(terminal ? { signIn: { terminal } } : {}) }),
  }));

/** Adds the SSH machine `target` (named `name`, else its target): its programs driven from here (`system`), or the Koi running there (`koi`). */
export function addSsh(target: string, mode: SshMode, name = target): Promise<Host> {
  const machine: Machine =
    mode === "system" ? { id: sshId(target), kind: "ssh", name, target } : { id: routeId({ via: "ssh", target }), kind: "koi", name, routes: [{ via: "ssh", target }] };
  return whileAdding(machine, () => registry.add(machine));
}

// The app came back, the network returned, or the machine woke: every machine not connected is tried again at once;
// with the network gone, those waiting to be are offline.
effect(() => {
  const [active, online] = [lifecycle() === "active", network().online, wakeCount()];
  untracked(() => {
    if (online && active) registry.retryAll();
    else if (!online) registry.goneOffline();
  });
});
