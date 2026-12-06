// The machines this app drives: this desktop's own host, and the hosts it has
// paired with on the local network, reconnected at launch. One Koi per machine
// hosts agents (desktop or terminal); a second finds the first running and
// hosts none. The web build (served by nsh) drives only the Koi running on the
// machine that serves the page, at Koi's port there.
import { LanServer } from "koi-lan";
import { effect, lifecycle, network, platform, signal, Storage, UrlScheme, untracked, wakeCount } from "nsh";
import { homedir } from "os";
import { agentIds, createHost, type Host } from "./host";
import { pairingDialog } from "./nav";
import { connect, type Mirror } from "./sync";
import { backoff, maxAttempts, pairedMachines, type Remote } from "./sync/paired";
import { defaultPort, listen } from "./sync/server";
import { openChannel } from "./sync/websocket";
import { notify } from "./ui/toast";

export type Machine = { address: string; host?: Host; error?: string };

/** Desktops and terminals run agents; phones, tablets and browsers only drive other machines. */
const runsAgents = platform.desktop && platform.os !== "web";
/** The app's data directory (the global `process`'s; none in a headless test). */
const dataDir = () => (globalThis as { process?: { dataDir?: string | null } }).process?.dataDir ?? null;
/** The port of the Koi already running on this machine, which then hosts the agents instead of this one. */
const runningElsewhere = runsAgents ? LanServer.running(dataDir()) : null;
/** Koi already runs on this machine (at this port): this one hosts no agents. */
export const alreadyRunning = runningElsewhere == null ? undefined : runningElsewhere || defaultPort;

/** This machine's agents, unless another Koi here hosts them. */
export const local = runsAgents && !alreadyRunning ? createHost(`${homedir().split("/").pop()} on ${platform.name}`) : undefined;
// What every composer asks first, asked as the app starts rather than once one shows: each agent's models, and its
// health (Codex's app-server takes a second or two after it starts to read its account). Until they answer, composers
// show what the last launch learned.
if (local) {
  void local.health(false, true);
  for (const agent of agentIds) local.models(agent, true).catch(() => {});
}

/** The page's address on the web (the app runs in a frame of its own: `location` is not the page's). */
const page = platform.os === "web" ? URL.parse(UrlScheme.url() ?? "") : null;
/** On the web, the Koi on the computer serving the page (`host:7650`): the one machine the page drives. */
export const servingMachine = platform.os === "web" ? `${page?.hostname || "localhost"}:${defaultPort}` : undefined;

/** Where phones and browsers pair with this desktop, once it listens. */
const own = local ? listen(local) : undefined;
/** How phones pair now with this desktop, or (on the web) with the desktop serving the page. */
export const pairing = () => own?.pairing() ?? servedHost()?.pairing();

/** The machines paired with, reconnected with `backoff` while their tries last, then offline until tried again. */
const paired = pairedMachines({
  open: (address) => openChannel(socketUrl(address)),
  // The web build pairs only with the machine serving it.
  load: async () => (servingMachine ? [] : JSON.parse((await Storage.getItem("pairings")) ?? "[]")),
  save: (next) => Storage.setItem("pairings", JSON.stringify(next)),
  online: () => network().online,
});
/** On the web, the machine serving the page, as the paired ones are known. */
const remotes = signal<Record<string, Remote>>({});
const allRemotes = () => ({ ...paired.remotes(), ...remotes() });

/** On the web, the host serving the page, while connected. */
const servedHost = signal<Mirror>();

export const machines = (): Machine[] =>
  [...(servingMachine ? [servingMachine] : []), ...paired.pairings().map(({ address }) => address).filter((address) => address !== servingMachine)].map((address) => ({
    address,
    ...allRemotes()[address],
  }));

const socketUrl = (address: string) => `${page?.protocol === "https:" ? "wss" : "ws"}://${address}`;

/** Pairs with the host at `address` (`ip:port`), shown with its code on that desktop. */
export const pair = (address: string, code: string) => paired.pair(address, code);

/** A failed pairing link: the connect dialog opens with what it carried, and why it failed. */
export const pairingLinkFailure = signal<{ address: string; code: string; error: string }>();

// A pairing link (`koi://pair?address=…&code=…`), as a phone's camera opens it from the desktop's QR code: it says
// whether it worked, and when not, the connect dialog opens with the link's address and code, to fix or try again.
UrlScheme.on("open", ({ url }) => {
  const link = new URL(url);
  const address = link.searchParams.get("address");
  const code = link.searchParams.get("code");
  if (link.host !== "pair" || !address || !code) return;
  pair(address, code).then(
    (host) => notify(`Connected to ${host.name}`),
    (error: unknown) => {
      pairingLinkFailure.set({ address, code, error: error instanceof Error ? error.message : String(error) });
      pairingDialog.set("connect");
    },
  );
});

export const reconnect = (address: string): Promise<Host | undefined> => {
  if (address === servingMachine) return (retryNow(), Promise.resolve(undefined));
  return paired.retryNow(address);
};

export const forget = (address: string) => paired.forget(address);

// The web build: a window onto the Koi on the machine serving it, paired like any device: once with the code that
// Koi shows, then with the lasting token it gave, kept in the page's storage. It reconnects as the desktop restarts: at once when the page comes back, the network returns or the
// machine wakes, else after a jittered wait doubling from a second to half a minute.

/** Where the web page's connection is: `unpaired` asks for a pairing code. */
export type WebPhase = "connecting" | "connected" | "backoff" | "offline" | "unpaired";
export const webPhase = signal<WebPhase>("connecting");
/** Why the last pairing failed, for the pairing screen. */
export const webPairingError = signal<string>();
/** What the page shows while it is not connected. */
export const webStatus = () =>
  ({ connecting: attempt ? "Reconnecting…" : "Connecting…", backoff: "Reconnecting…", offline: "Offline", unpaired: "Not paired", connected: "Connected" })[webPhase()];

const tokenKey = "web-token";
const refused = "Wrong or expired pairing code";
let attempt = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let busy = false;

async function attach(secret?: string) {
  if (!servingMachine || busy || webPhase() === "connected") return;
  clearTimeout(timer);
  if (!network().online) return (servedHost()?.setRetrying(false), webPhase.set("offline"));
  const used = secret ?? (await Storage.getItem(tokenKey)) ?? undefined;
  if (!used) return webPhase.set("unpaired");
  busy = true;
  webPhase.set("connecting");
  try {
    const known = servedHost();
    const channel = await openChannel(socketUrl(servingMachine));
    const host = known ? (await known.reconnect(channel), known) : await connect(channel, used, { retry: retryNow });
    await Storage.setItem(tokenKey, host.token);
    attempt = 0;
    webPairingError.set(undefined);
    remotes.update((all) => ({ ...all, [servingMachine]: { host } }));
    servedHost.set(host);
    webPhase.set("connected");
    // It stays, shown as disconnected, until the next connection brings it up to date.
    if (!known)
      host.onClose(() => {
        webPhase.set("backoff");
        schedule();
      });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === refused) {
      // The code was wrong or used up, or the desktop forgot this browser.
      if (!secret) await Storage.removeItem(tokenKey);
      webPairingError.set(secret ? message : undefined);
      webPhase.set("unpaired");
      if (secret) throw error;
    } else {
      remotes.update((all) => ({ ...all, [servingMachine]: { host: all[servingMachine]?.host, error: message } }));
      schedule();
      if (secret) throw error;
    }
  } finally {
    busy = false;
  }
}

/** The next try, while they last: then (or with the network gone) the page is offline, and what it sends fails at once. */
function schedule() {
  clearTimeout(timer);
  const retrying = network().online && attempt < maxAttempts;
  servedHost()?.setRetrying(retrying);
  if (!retrying) return webPhase.set("offline");
  webPhase.set("backoff");
  timer = setTimeout(() => void attach(), backoff(++attempt));
}

/** Tries again now, when the page is waiting to, with a fresh round of tries after it. */
function retryNow() {
  if (webPhase() !== "backoff" && webPhase() !== "offline") return;
  attempt = 0;
  servedHost()?.setRetrying(true);
  void attach();
}

/** Pairs this page with the Koi serving it, with the code that desktop shows. */
export const pairBrowser = (code: string) => attach(code.trim());

if (servingMachine) {
  void attach();
  effect(() => {
    // The page came back, the network returned, or the machine woke: no need to wait out the delay.
    const [active, online] = [lifecycle() === "active", network().online, wakeCount()];
    untracked(() => {
      if (online && active) retryNow();
      else if (!online && webPhase() === "backoff") (clearTimeout(timer), servedHost()?.setRetrying(false), webPhase.set("offline"));
    });
  });
}
// The app came back, the network returned, or the machine woke: every paired machine not connected is tried again at
// once; with the network gone, those waiting to be are offline.
effect(() => {
  const [active, online] = [lifecycle() === "active", network().online, wakeCount()];
  untracked(() => {
    if (online && active) paired.retryAll();
    else if (!online) paired.goneOffline();
  });
});

/** Every machine reachable now: this desktop first. */
export const hosts = (): Host[] => [local, ...machines().map((machine) => machine.host)].filter((host): host is Host => !!host);
export const hostNamed = (name: string) => hosts().find((host) => host.name === name);
