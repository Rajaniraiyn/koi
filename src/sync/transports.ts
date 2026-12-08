// A Koi route is a way to open a `Channel`; the host is mirrored over it (`connect`) and reconnects over whichever route answers next.
import { UrlScheme } from "nsh";
import { connect as connectSocket } from "websocket";
import { messageOf } from "../lib/errors";
import { inPage } from "../lib/traits";
import { type Channel, connect } from ".";
import { type KoiMachine, type Reached, type ReachOptions, type MachineRoute, SignInRequired, type Transport } from "./machine";

/** A `Channel` over the WebSocket at `url`. */
export async function openChannel(url: string): Promise<Channel> {
  const socket = await connectSocket(url);
  const messages = new Set<(text: string) => void>();
  const closes = new Set<() => void>();
  (async () => {
    try {
      for (let data; (data = await socket.read()) !== null; ) {
        const text = typeof data === "string" ? data : new TextDecoder().decode(data);
        messages.forEach((listener) => listener(text));
      }
    } finally {
      closes.forEach((listener) => listener());
    }
  })().catch((error: unknown) => console.error("Could not read from a device:", messageOf(error)));
  return {
    send: (text) => socket.write(text),
    onMessage: (listener) => void messages.add(listener),
    onClose: (listener) => void closes.add(listener),
    close: () => void socket.close().catch(() => {}),
  };
}

/** How each route opens a channel; `ssh` and `here` bring the secret their Koi left in its rendezvous file. */
type KoiRoutes = {
  lan(address: string): Promise<Channel>;
  ssh(target: string, options?: Pick<ReachOptions, "signIn">): Promise<{ channel: Channel; secret: string }>;
  here(): Promise<{ channel: Channel; secret: string }>;
};

/** TLS when the page itself is https (web build). Failing, it says what to check rather than the socket's words. */
export function lanRoute(address: string): Promise<Channel> {
  const secure = inPage && URL.parse(UrlScheme.url() ?? "")?.protocol === "https:";
  return openChannel(`${secure ? "wss" : "ws"}://${address}`).catch(() => {
    throw new Error(`Couldn't reach Koi at ${address}. Check that it's running there and on this device's network, and that a firewall isn't blocking it.`);
  });
}

/** The first route that opens carries the machine, with the secret from `ReachOptions` (a pairing code), else the route's, else the machine's token. */
export function koiTransport(routes: KoiRoutes, available = true): Transport<KoiMachine> {
  async function open(machine: KoiMachine, options: Pick<ReachOptions, "signIn">): Promise<{ channel: Channel; secret?: string; route: MachineRoute }> {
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
    // Prefer the sign-in request, else the first failure.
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
