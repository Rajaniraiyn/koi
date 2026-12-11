// A Koi route is a way to open a `Channel`; the host is mirrored over it (`connect`) and reconnects over whichever route answers next.
import { UrlScheme } from "nsh";
import { connect as connectSocket } from "websocket";
import { messageOf } from "../lib/errors";
import { budgetsFor } from "../lib/budgets";
import { inPage } from "../lib/traits";
import { answeredByAnother, type Channel, connect } from ".";
import { installOf, type KoiMachine, type Reached, type ReachOptions, type MachineRoute, SignInRequired, type Transport } from "./machine";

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

/**
 * The first route that opens and answers as the machine carries it, with the secret from `ReachOptions` (a pairing code),
 * else the route's, else the machine's token. A route where another Koi answers is passed over: the machine may be on
 * the next one, or back at this one later.
 */
export function koiTransport(routes: KoiRoutes, available = true): Transport<KoiMachine> {
  async function opened(route: MachineRoute, options: Pick<ReachOptions, "signIn">): Promise<{ channel: Channel; secret?: string }> {
    if (route.via === "lan") return { channel: await routes.lan(route.address) };
    if (route.via === "ssh") return routes.ssh(route.target, options);
    return routes.here();
  }

  /** `attach` takes up the first route that opens, unless another Koi answers there; then the next is tried. */
  async function through<T>(machine: KoiMachine, options: Pick<ReachOptions, "signIn">, attach: (channel: Channel, secret: string | undefined, route: MachineRoute) => Promise<T>): Promise<T> {
    const failures: unknown[] = [];
    for (const route of machine.routes) {
      let open: { channel: Channel; secret?: string };
      try {
        open = await opened(route, options);
      } catch (error) {
        failures.push(error);
        continue;
      }
      try {
        return await attach(open.channel, open.secret, route);
      } catch (error) {
        open.channel.close();
        if (!answeredByAnother(error)) throw error;
        failures.push(error);
      }
    }
    // Prefer the sign-in request, else the first failure.
    throw failures.find((error) => error instanceof SignInRequired) ?? failures[0];
  }

  return {
    available,
    async reach(machine, options = {}): Promise<Reached> {
      const install = installOf(machine);
      const { mirror, route } = await through(machine, options, async (channel, secret, route) => ({
        mirror: await connect(channel, options.secret ?? secret ?? machine.token ?? "", { retry: options.retry, install, warm: budgetsFor({ remote: true }).warmChats }),
        route,
      }));
      const token = route.via === "lan" ? mirror.token : machine.token;
      return {
        host: mirror,
        token: route.via === "lan" ? mirror.token : undefined,
        onClose: (listener) => mirror.onClose(listener),
        reconnect: (again = {}) => through(machine, again, (channel, secret) => mirror.reconnect(channel, secret ?? token)),
        setRetrying: (retrying) => mirror.setRetrying(retrying),
        close: () => mirror.close(),
      };
    },
  };
}
