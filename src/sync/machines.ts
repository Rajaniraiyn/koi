// The machines this app drives: this desktop's own host, and the hosts it has paired with on the local network,
// reconnected at launch. One Koi per machine hosts agents (desktop or terminal); a second finds the first running and
// hosts none. The web build (served by nsh) drives only the Koi running on the machine that serves the page, at Koi's
// port there: a paired machine like any other, whose token the page keeps and which asks for a code when it has none.
import { LanServer } from "koi-lan";
import { effect, lifecycle, network, platform, signal, Storage, UrlScheme, untracked, wakeCount } from "nsh";
import { homedir } from "os";
import { z } from "zod";
import { pairingDialog } from "../app/nav";
import { createHost, type Host } from "../host";
import { messageOf } from "../lib/errors";
import { persisted } from "../lib/persisted";
import { runsAgents, web } from "../lib/platform";
import { notify } from "../ui/toast";
import { type PairingStore, pairedMachines, pairingSchema, type Remote } from "./paired";
import { defaultPort, listen } from "./server";
import { openChannel } from "./websocket";

export type Machine = Remote & { address: string };

/** The port of the Koi already running on this machine, which then hosts the agents instead of this one. */
const runningElsewhere = runsAgents ? LanServer.running(typeof process === "undefined" ? null : process.dataDir) : null;
/** Koi already runs on this machine (at this port): this one hosts no agents. */
export const alreadyRunning = runningElsewhere == null ? undefined : runningElsewhere || defaultPort;

/** This machine's agents, unless another Koi here hosts them. */
export const local = runsAgents && !alreadyRunning ? createHost(`${homedir().split("/").pop()} on ${platform.name}`) : undefined;

/** The page's address on the web (the app runs in a frame of its own: `location` is not the page's). */
const page = web ? URL.parse(UrlScheme.url() ?? "") : null;
/** On the web, the Koi on the computer serving the page (`host:7650`): the one machine the page drives. */
export const servingMachine = web ? `${page?.hostname || "localhost"}:${defaultPort}` : undefined;

/** Where phones and browsers pair with this desktop, once it listens. */
const own = local ? listen(local) : undefined;

/** The pairings kept as a list of machines and their tokens ("pairings"). */
const savedPairings = (): PairingStore => persisted("pairings", [], z.array(pairingSchema));

/**
 * The page's one pairing, kept as its token alone ("web-token"): signed in once with the code the serving Koi shows,
 * then with the lasting token it gave.
 */
function pageToken(address: string): PairingStore {
  const pairings = signal<{ address: string; token: string }[]>([]);
  const loaded = Storage.getItem("web-token").then(
    (token) => token && pairings.update((now) => (now.length ? now : [{ address, token }])),
    () => {},
  );
  const set = (next: { address: string; token: string }[]) => {
    pairings.set(next);
    const token = next.find((pairing) => pairing.address === address)?.token;
    void (token ? Storage.setItem("web-token", token) : Storage.removeItem("web-token")).catch(() => {});
  };
  return Object.assign(() => pairings(), { set, loaded: loaded.then(() => {}) });
}

const socketUrl = (address: string) => `${page?.protocol === "https:" ? "wss" : "ws"}://${address}`;

/** The machines paired with, reconnected with `backoff` while their tries last, then offline until tried again. */
const paired = pairedMachines({
  open: (address) => openChannel(socketUrl(address)),
  store: servingMachine ? pageToken(servingMachine) : savedPairings(),
  online: () => network().online,
});

/** Every machine this device drives: the one serving the page first, then those paired with. */
export const machines = (): Machine[] =>
  [...new Set([...(servingMachine ? [servingMachine] : []), ...paired.pairings().map(({ address }) => address)])].map((address) => ({ address, ...paired.remotes()[address] }));

/** How phones pair now with this desktop, or (on the web) with the desktop serving the page. */
export const pairing = () => own?.pairing() ?? (servingMachine ? paired.remotes()[servingMachine]?.host?.pairing() : undefined);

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
      pairingLinkFailure.set({ address, code, error: messageOf(error) });
      pairingDialog.set("connect");
    },
  );
});

/** An unpaired machine asks for a new code: the connect dialog opens with its address filled in (on the web, with the page's own code prompt). */
export function pairAgain(address: string) {
  if (!servingMachine) pairingLinkFailure.set({ address, code: "", error: "That machine no longer knows this device. Enter the code it shows to pair again." });
  pairingDialog.set("connect");
}

export const reconnect = (address: string): Promise<Host | undefined> => paired.retryNow(address);

export const forget = (address: string) => paired.forget(address);

/** Where the web page's connection is: `unpaired` asks for a pairing code. */
type WebPhase = "connecting" | "connected" | "backoff" | "offline" | "unpaired";
/** Why the last pairing of this page failed, for the pairing screen. */
export const webPairingError = signal<string>();

/** The serving machine as a connection phase (on the web). */
export function webPhase(): WebPhase {
  const remote = servingMachine ? paired.remotes()[servingMachine] : undefined;
  if (!paired.restored()) return "connecting";
  if (!servingMachine || remote?.unpaired || !paired.pairings().some(({ address }) => address === servingMachine)) return "unpaired";
  if (remote?.host?.connected()) return "connected";
  if (remote?.retrying) return remote.host || remote.error ? "backoff" : "connecting";
  return remote?.host || remote?.error ? "offline" : "connecting";
}

/** What the page shows while it is not connected. */
export const webStatus = () => ({ connecting: "Connecting…", backoff: "Reconnecting…", offline: "Offline", unpaired: "Not paired", connected: "Connected" })[webPhase()];

/** Pairs this page with the Koi serving it, with the code that desktop shows. */
export const pairBrowser = async (code: string) => {
  if (!servingMachine) return;
  try {
    await paired.pair(servingMachine, code.trim());
    webPairingError.set(undefined);
  } catch (error) {
    webPairingError.set(messageOf(error));
    throw error;
  }
};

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
export const hosts = (): Host[] => [...(local ? [local] : []), ...machines().flatMap(({ host }) => (host ? [host] : []))];
export const hostNamed = (name: string) => hosts().find((host) => host.name === name);
