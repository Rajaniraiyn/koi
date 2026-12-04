// The machines this app drives: this desktop's own host, and the hosts it has
// paired with on the local network, reconnected at launch. One Koi per machine
// hosts agents (desktop or terminal); a second finds the first running and
// hosts none. The web build (served by nsh) drives only the Koi running on the
// machine that serves the page, at Koi's port there.
import { LanServer } from "koi-lan";
import { effect, lifecycle, network, platform, signal, Storage, UrlScheme, untracked, wakeCount } from "nsh";
import { homedir } from "os";
import { createHost, type Host } from "./host";
import { connect, type Mirror } from "./sync";
import { defaultPort, listen } from "./sync/server";
import { openChannel } from "./sync/websocket";

/** A machine paired with: where it is, and the token it gave this device. */
type Pairing = { address: string; token: string };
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

/** The page's address on the web (the app runs in a frame of its own: `location` is not the page's). */
const page = platform.os === "web" ? URL.parse(UrlScheme.url() ?? "") : null;
/** On the web, the Koi on the computer serving the page (`host:7650`): the one machine the page drives. */
export const servingMachine = platform.os === "web" ? `${page?.hostname || "localhost"}:${defaultPort}` : undefined;

/** Where phones and browsers pair with this desktop, once it listens. */
const own = local ? listen(local) : undefined;
/** How phones pair now with this desktop, or (on the web) with the desktop serving the page. */
export const pairing = () => own?.pairing() ?? servedHost()?.pairing();

const pairings = signal<Pairing[]>([]);
const remotes = signal<Record<string, { host?: Mirror; error?: string }>>({});
const save = (next: Pairing[]) => (pairings.set(next), Storage.setItem("pairings", JSON.stringify(next)));

/** On the web, the host serving the page, while connected. */
const servedHost = signal<Mirror>();

export const machines = (): Machine[] =>
  [...(servingMachine ? [servingMachine] : []), ...pairings().map(({ address }) => address).filter((address) => address !== servingMachine)].map((address) => ({ address, ...remotes()[address] }));

const socketUrl = (address: string) => `${page?.protocol === "https:" ? "wss" : "ws"}://${address}`;

/** Connects to `address`; a machine mirrored before takes up the new connection in place, so what shows it catches up rather than freezing. */
async function open(address: string, secret: string, known?: Mirror) {
  const channel = await openChannel(socketUrl(address));
  if (!known) return connect(channel, secret);
  await known.reconnect(channel);
  return known;
}

/** `secret`: a pairing code (a new pairing), else the token, with which a mirror this device has of it reconnects. */
async function reach(address: string, secret: string, pairing = false) {
  try {
    const host = await open(address, secret, pairing ? undefined : remotes()[address]?.host);
    remotes.update((all) => ({ ...all, [address]: { host } }));
    return host;
  } catch (error) {
    remotes.update((all) => ({ ...all, [address]: { host: all[address]?.host, error: error instanceof Error ? error.message : String(error) } }));
    throw error;
  }
}

/** Pairs with the host at `address` (`ip:port`), shown with its code on that desktop. */
export async function pair(address: string, code: string) {
  const host = await reach(address, code, true);
  await save([...pairings().filter((pairing) => pairing.address !== address), { address, token: host.token }]);
  return host;
}

// A pairing link (`koi://pair?address=…&code=…`), as a phone's camera opens it from the desktop's QR code.
UrlScheme.on("open", ({ url }) => {
  const link = new URL(url);
  const address = link.searchParams.get("address");
  const code = link.searchParams.get("code");
  if (link.host === "pair" && address && code) pair(address, code).catch(() => {});
});

export const reconnect = (address: string) => {
  if (address === servingMachine) return (retryNow(), Promise.resolve(undefined));
  const pairing = pairings().find((saved) => saved.address === address);
  return pairing ? reach(pairing.address, pairing.token) : Promise.reject(new Error(`Not paired with ${address}`));
};

export async function forget(address: string) {
  remotes()[address]?.host?.close?.();
  remotes.update(({ [address]: _, ...rest }) => rest);
  await save(pairings().filter((pairing) => pairing.address !== address));
}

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

/** The delay before the next try: 1 s doubling to 30 s, between half and all of it. */
export const backoff = (attempt: number) => Math.min(30_000, 1000 * 2 ** Math.max(0, attempt - 1)) * (0.5 + Math.random() / 2);

async function attach(secret?: string) {
  if (!servingMachine || busy || webPhase() === "connected") return;
  clearTimeout(timer);
  if (!network().online) return webPhase.set("offline");
  const used = secret ?? (await Storage.getItem(tokenKey)) ?? undefined;
  if (!used) return webPhase.set("unpaired");
  busy = true;
  webPhase.set("connecting");
  try {
    const known = servedHost();
    const host = await open(servingMachine, used, known);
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

function schedule() {
  clearTimeout(timer);
  if (!network().online) return webPhase.set("offline");
  webPhase.set("backoff");
  timer = setTimeout(() => void attach(), backoff(++attempt));
}

/** Tries again now, when the page is waiting to. */
function retryNow() {
  if (webPhase() === "backoff" || webPhase() === "offline") void attach();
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
      else if (!online && webPhase() === "backoff") (clearTimeout(timer), webPhase.set("offline"));
    });
  });
} else
  Storage.getItem("pairings").then((saved) => {
    pairings.set(saved ? JSON.parse(saved) : []);
    pairings().forEach(({ address, token }) => reach(address, token).catch(() => {}));
  });

/** Every machine reachable now: this desktop first. */
export const hosts = (): Host[] => [local, ...machines().map((machine) => machine.host)].filter((host): host is Host => !!host);
export const hostNamed = (name: string) => hosts().find((host) => host.name === name);
