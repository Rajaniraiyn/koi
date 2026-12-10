// Wires the machines this app drives: this machine first (in-process, or another Koi here that holds the instance lock), then the kept ones.
import { LanServer } from "../native/lan";
import { computed, effect, lifecycle, network, signal, UrlScheme, untracked, wakeCount } from "nsh";
import { sameItems } from "../lib/same";
import { Application } from "nsh/desktop";
import { homedir } from "os";
import { pairingDialog } from "./nav";
import { useRemoteHosts } from "../conversation/remotes";
import { busy, createHost, type Host } from "../host";
import { askBeforeQuitting } from "./presence";
import { parsePairingLink } from "../host/pairing";
import { thisHost } from "../host/storage";
import { availableSessionStore } from "../host/session-store";
import { messageOf } from "../lib/errors";
import { deviceName, hostsAgents, inPage } from "../lib/traits";
import { sshTargets as configuredTargets } from "../ssh/config";
import { koiRoute, probeKoi, sshTransport } from "../ssh/transport";
import { notify } from "../ui/toast";
import { type Machine, type MachineEntry, type MachineState, type MachineStore, type MachineRoute, routeId, type SshMode, sshId } from "../sync/machine";
import { createRegistry, machineStore, routeName, webMachineStore } from "../sync/registry";
import { defaultPort, listen } from "../sync/pairing-server";
import { koiTransport, lanRoute } from "../sync/transports";

// Only machines that run agents have a home folder (a phone has none).
const thisName = () => `${homedir().split("/").pop()} on ${deviceName}`;

const anotherHere = hostsAgents && LanServer.running() !== null;

// Its agents may delegate to the other machines this app pairs with (`hosts`), once the user enables each.
export const local = hostsAgents && !anotherHere ? createHost(thisHost, thisName(), undefined, undefined, availableSessionStore(thisHost), { hosts: () => hosts() }) : undefined;

const own = local ? listen(local) : undefined;

// Agents run as children of this app: none outlives it, so a quit while they work asks first.
if (local) {
  Application.on("quit", () => local.closeAgents());
  askBeforeQuitting(() => local.sessions().filter((session) => busy(session.status)).length);
}

const isHere = (machine: Machine) => machine.kind === "koi" && machine.routes.some((route) => route.via === "here");

/** `store`, with the other Koi on this machine listed first and never kept. */
function withAnotherHere(store: MachineStore): MachineStore {
  const here = signal<Machine[]>([{ id: routeId({ via: "here" }), kind: "koi", name: thisName(), routes: [{ via: "here" }] }]);
  const set = (next: Machine[]) => (here.set(next.filter(isHere)), store.set(next.filter((machine) => !isHere(machine))));
  return Object.assign(() => [...here(), ...store()], { set, loaded: store.loaded });
}

// On the web the app runs in its own frame, so `location` is not the page's.
const page = inPage ? `${URL.parse(UrlScheme.url() ?? "")?.hostname || "localhost"}:${defaultPort}` : undefined;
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
    ssh: sshTransport({ storage: availableSessionStore }),
  },
  online: () => network().online,
});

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

const whereOf = (machine: Machine) => (machine.kind === "ssh" ? machine.target : machine.routes.flatMap((route: MachineRoute) => (route.via === "here" ? [] : [routeName(route)]))[0]);

/** The same items, one by one. */
const sameEntry = (a: MachineEntry, b: MachineEntry) => a.id === b.id && a.kind === b.kind && a.name === b.name && a.where === b.where && a.state === b.state;

// Kept, so an unchanged machine's entry compares equal.
const unknown: MachineState = {};
const localState: MachineState | undefined = local && { host: local };

export const machineList = computed(
  (): MachineEntry[] => {
    const states = registry.states();
    const listed = [...registry.machines().map((machine) => ({ machine, state: states[machine.id] })), ...adding()];
    const seen = new Set<string>();
    const entries = listed.flatMap(({ machine, state = states[machine.id] ?? unknown }): MachineEntry[] => {
      if (seen.has(machine.id)) return [];
      seen.add(machine.id);
      return [{ id: machine.id, kind: isHere(machine) ? "this" : machine.kind, name: state.host?.name ?? machine.name, where: whereOf(machine), state }];
    });
    return local && localState ? [{ id: local.id, kind: "this", name: local.name, state: localState }, ...entries] : entries;
  },
  { equals: (a, b) => a.length === b.length && a.every((entry, at) => sameEntry(entry, b[at])) },
);

/** Whether the kept machines have loaded; before that none shows as unpaired. */
export const restored = () => registry.restored();

export const hosts = computed((): Host[] => machineList().flatMap(({ state }) => (state.host ? [state.host] : [])), { equals: sameItems });
export const hostById = (id: string) => hosts().find((host) => host.id === id);
// A delegated task's card and panel reach its machine through these.
useRemoteHosts(hostById);

/** The current pairing: this desktop's, else that of the Koi it drives. */
export const pairing = () => own?.pairing() ?? hosts().map((host) => host.pairing?.()).find(Boolean);

/** Pairs with the Koi at `address` (`ip:port`) using the code its desktop shows. */
export const pair = (address: string, code: string) => registry.pair({ via: "lan", address }, code.trim());

export const pairingLinkFailure = signal<{ address: string; code: string; error: string }>();

// Pairing link `koi://pair?address=…&code=…` (the desktop's QR code); on failure the Add machine dialog opens with it.
UrlScheme.on("open", ({ url }) => {
  const link = parsePairingLink(url);
  if (!link) return;
  const { address, code } = link;
  pair(address, code).then(
    (host) => notify(`Connected to ${host.name}`),
    (error: unknown) => {
      pairingLinkFailure.set({ address, code, error: messageOf(error) });
      pairingDialog.set("connect");
    },
  );
});

export const reconnectMachine = (machine: Pick<MachineEntry, "id">): Promise<Host> => registry.retryNow(machine.id);
export const forgetMachine = (id: string) => registry.forget(id);
export const signIn = (machine: Pick<MachineEntry, "id">): Promise<Host> => registry.signIn(machine.id);

/** For a Koi that forgot this device: opens the Add machine dialog at its address (on the web, the page's code prompt). */
export function pairMachineAgain(machine: Pick<MachineEntry, "kind" | "where">) {
  if (machine.kind === "koi" && machine.where && !inPage)
    pairingLinkFailure.set({ address: machine.where, code: "", error: "That machine no longer knows this device. Enter the code it shows to pair again." });
  pairingDialog.set("connect");
}

export const sshTargets = (): Promise<string[]> => configuredTargets();

/** Whether Koi runs on `target`; a sign-in ssh asks for shows on the machine being added. */
export const probeSsh = (target: string): Promise<{ koi: boolean }> =>
  whileAdding({ id: sshId(target), kind: "ssh", name: target, target }, async (show) => ({
    koi: await probeKoi(target, { signIn: (terminal) => show(terminal ? { signIn: { terminal } } : {}) }),
  }));

export function addSsh(target: string, mode: SshMode, name = target): Promise<Host> {
  const machine: Machine =
    mode === "system" ? { id: sshId(target), kind: "ssh", name, target } : { id: routeId({ via: "ssh", target }), kind: "koi", name, routes: [{ via: "ssh", target }] };
  return whileAdding(machine, () => registry.add(machine));
}

// On resume, network return or wake, retry every unconnected machine at once; with no network, waiting ones go offline.
effect(() => {
  const [active, online] = [lifecycle() === "active", network().online, wakeCount()];
  untracked(() => {
    if (online && active) registry.retryAll();
    else if (!online) registry.goneOffline();
  });
});
