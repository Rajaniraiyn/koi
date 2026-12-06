// The desktop's side of pairing: accepts devices on the local network through
// koi-lan. Every connection pairs, this machine's own browser too: once with a
// code that works one time and for five minutes (renewed after ten wrong
// tries), then with a token of its own to reconnect with, kept as
// "device-tokens".
import { LanServer } from "koi-lan";
import { signal } from "nsh";
import { z } from "zod";
import type { LocalHost } from "../host";
import { persisted } from "../lib/persisted";
import { type Channel, type Pairing, type PairingFeed, serve } from ".";

/** Koi's usual port. */
export const defaultPort = 7650;
const lifetime = 5 * 60_000;
const maxFailures = 10;
const random = (digits: number) => String(crypto.getRandomValues(new Uint32Array(1))[0] % 10 ** digits).padStart(digits, "0");
const newToken = () => [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

export type { Pairing } from ".";

/** Serves `host` at `port` (another free one when it is taken). */
export function listen(host: LocalHost, port = defaultPort) {
  const pairing = signal<Pairing>();
  const watchers = new Set<() => void>();
  const feed: PairingFeed = { current: pairing, observe: (watcher) => (watchers.add(watcher), () => void watchers.delete(watcher)) };
  /** The devices' lasting tokens. */
  const tokens = persisted("device-tokens", [], z.array(z.string()));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let address = "";
  let failures = 0;
  /** A new code, which the next one replaces when it is used or expires. */
  const renew = () => {
    clearTimeout(timer);
    failures = 0;
    pairing.set({ address, code: random(6), expires: Date.now() + lifetime });
    watchers.forEach((watcher) => watcher());
    timer = setTimeout(renew, lifetime);
  };
  const admit = (secret: string) => {
    if (tokens().includes(secret)) return secret;
    const current = pairing();
    if (!current || secret !== current.code || Date.now() > current.expires) {
      if (++failures >= maxFailures) renew(); // guessing: a new code
      return undefined;
    }
    renew();
    const token = newToken();
    tokens.update((all) => [...all, token]);
    return token;
  };

  (async () => {
    await tokens.loaded;
    let server: LanServer;
    try {
      server = new LanServer(port);
    } catch {
      server = new LanServer(0); // another program has the usual port
    }
    address = `${LanServer.address() ?? "localhost"}:${server.port}`;
    renew();

    const open = new Map<number, { message: Set<(text: string) => void>; close: Set<() => void> }>();
    for (let event; (event = await server.next()); ) {
      const { id, text } = event;
      let listeners = open.get(id);
      if (!listeners) {
        const created = { message: new Set<(text: string) => void>(), close: new Set<() => void>() };
        open.set(id, (listeners = created));
        const channel: Channel = {
          send: (text) => server.send(id, text),
          onMessage: (listener) => void created.message.add(listener),
          onClose: (listener) => void created.close.add(listener),
          close: () => server.close(id),
        };
        // A paired browser or app on this machine also shows the pairing code, to pair phones from it; a device on
        // another machine learns the address its pages are at (`Host.address`): this machine's localhost is not its.
        serve(host, channel, admit, event.local ? { pairing: feed } : { address: LanServer.address() ?? undefined });
      }
      if (text == null) {
        listeners.close.forEach((listener) => listener());
        open.delete(id);
      } else listeners.message.forEach((listener) => listener(text));
    }
  })();
  return { pairing, renew };
}

/** The link a phone's camera opens Koi with, to pair with this desktop. */
export const pairUrl = ({ address, code }: Pairing) => `koi://pair?address=${encodeURIComponent(address)}&code=${code}`;
