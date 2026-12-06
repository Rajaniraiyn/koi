// How a Koi is reached: one of its routes opens a `Channel` to it, and its host is mirrored here over it (`connect`).
// A route is only a way to open a channel: koi-lan's WebSocket at an address on the network (`lan`, a Tailscale address
// too), a stream to koi-lan on the far machine's loopback through SSH (`ssh`), or this machine's own (`here`), the last
// two with the secret their Koi left in its rendezvous file. Whichever carried it, the mirror is the same, and reconnects
// over whichever answers next.
import { UrlScheme } from "nsh";
import { web } from "../lib/platform";
import { type Channel, connect } from ".";
import { type KoiMachine, type Reached, type ReachOptions, type Route, SignInRequired, type Transport } from "./machine";
import { openChannel } from "./websocket";

/**
 * How a Koi's routes open: a channel to the koi-lan at `address`, one through SSH to `target`'s, or one to this machine's
 * own (`here`), the last two with the secret their Koi left.
 */
export type KoiRoutes = {
  lan(address: string): Promise<Channel>;
  ssh(target: string, options?: Pick<ReachOptions, "signIn">): Promise<{ channel: Channel; secret: string }>;
  here(): Promise<{ channel: Channel; secret: string }>;
};

/** A channel to the koi-lan at `address`: over TLS when the page itself is (the web build, served over https). */
export function lanRoute(address: string): Promise<Channel> {
  const secure = web && URL.parse(UrlScheme.url() ?? "")?.protocol === "https:";
  return openChannel(`${secure ? "wss" : "ws"}://${address}`);
}

/**
 * Reaches Koi machines through `routes`: the first of a machine's routes that opens carries it, with the secret
 * `ReachOptions` gives (a pairing code), else the route's own (SSH's rendezvous secret), else the machine's token.
 * `available`: whether this device reaches Koi machines (every device does).
 */
export function koiTransport(routes: KoiRoutes, available = true): Transport<KoiMachine> {
  /** The first route that opens: its channel, the secret it comes with, and which it was. */
  async function open(machine: KoiMachine, options: Pick<ReachOptions, "signIn">): Promise<{ channel: Channel; secret?: string; route: Route }> {
    const failures: unknown[] = [];
    for (const route of machine.routes) {
      try {
        if (route.via === "lan") return { channel: await routes.lan(route.address), route };
        if (route.via === "ssh") return { ...(await routes.ssh(route.target, options)), route };
        return { ...(await routes.here()), route };
      } catch (error) {
        failures.push(error);
      }
    }
    // Every route failed: the one that wants the user to sign in says what to do; else the first says why.
    throw failures.find((error) => error instanceof SignInRequired) ?? failures[0];
  }

  return {
    available,
    async reach(machine, options = {}): Promise<Reached> {
      const first = await open(machine, options);
      const mirror = await connect(first.channel, options.secret ?? first.secret ?? machine.token ?? "", { retry: options.retry }).catch((error: unknown) => {
        first.channel.close();
        throw error;
      });
      /** What the Koi admits over its network: the token it gave when reached there (paired), else the kept one. */
      const token = first.route.via === "lan" ? mirror.token : machine.token;
      return {
        host: mirror,
        token: first.route.via === "lan" ? mirror.token : undefined,
        onClose: (listener) => mirror.onClose(listener),
        async reconnect(again = {}) {
          const next = await open(machine, again);
          await mirror.reconnect(next.channel, next.secret ?? token).catch((error: unknown) => {
            next.channel.close();
            throw error;
          });
        },
        setRetrying: (retrying) => mirror.setRetrying(retrying),
        close: () => mirror.close(),
      };
    },
  };
}
