// The desktop's side of pairing through koi-lan. A one-use code (five minutes, renewed after ten wrong tries) earns a
// lasting token ("device-tokens"). A local connection may bring this launch's secret from the rendezvous file instead.
import { LanServer } from "../native/lan";
import { signal, Storage } from "nsh";
import { z } from "zod";
import type { LocalHost } from "../host";
import { messageOf } from "../lib/errors";
import { persisted } from "../lib/persisted";
import type { Pairing, PairingFeed } from "../host/pairing";
import { type Channel, serve } from ".";

export const defaultPort = 7650;
const lifetime = 5 * 60_000;
const maxFailures = 10;
const random = (digits: number) => String(crypto.getRandomValues(new Uint32Array(1))[0] % 10 ** digits).padStart(digits, "0");
const newToken = () => [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

let id: Promise<string> | undefined;
/** This install's id, made once: which Koi this is, however a device reaches it. */
export function installId(): Promise<string> {
  id ??= Storage.getItem("koi-id")
    .catch(() => null)
    .then((kept) => {
      if (kept) return kept;
      const made = newToken();
      void Storage.setItem("koi-id", made).catch(() => {});
      return made;
    });
  return id;
}

/** Whether this run keeps what it is given (a data dir): the installed app does; a test or a preview keeps nothing. */
const keeps = typeof process !== "undefined" && process.dataDir !== null;

/** Serves `host` at `port` (or a free one if taken). `secret` is admitted only from local connections and written to the rendezvous file when the app has a data dir.
 * The usual port belongs to a Koi that keeps its pairings: a run without a data dir takes a free one, or the devices
 * paired with the installed app would reach it, be refused and count themselves unpaired. */
export function listen(host: LocalHost, port = keeps ? defaultPort : 0) {
  const pairing = signal<Pairing>();
  const watchers = new Set<() => void>();
  const feed: PairingFeed = { current: pairing, observe: (watcher) => (watchers.add(watcher), () => void watchers.delete(watcher)) };
  const tokens = persisted("device-tokens", [], z.array(z.string()));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let address = "";
  let failures = 0;
  const renew = () => {
    clearTimeout(timer);
    failures = 0;
    pairing.set({ address, code: random(6), expires: Date.now() + lifetime });
    watchers.forEach((watcher) => watcher());
    timer = setTimeout(renew, lifetime);
  };
  const secret = newToken();
  const admit = (given: string, local: boolean) => {
    if (local && given === secret) return secret;
    if (tokens().includes(given)) return given;
    const current = pairing();
    if (!current || given !== current.code || Date.now() > current.expires) {
      if (++failures >= maxFailures) renew(); // guessing: a new code
      return undefined;
    }
    renew();
    const token = newToken();
    tokens.update((all) => [...all, token]);
    return token;
  };

  (async () => {
    const [self] = await Promise.all([installId(), tokens.loaded]);
    let server: LanServer;
    try {
      server = new LanServer(port);
    } catch {
      server = new LanServer(0); // another program has the usual port
    }
    address = `${LanServer.address() ?? "localhost"}:${server.port}`;
    renew();
    if (keeps) {
      try {
        server.advertise(self, secret);
      } catch (error) {
        console.error("Could not leave the rendezvous file:", messageOf(error));
      }
    }

    const open = new Map<number, { message: Set<(text: string) => void>; close: Set<() => void> }>();
    for (let event; (event = await server.next()); ) {
      const { id, text } = event;
      let listeners = open.get(id);
      if (!listeners) {
        const created = { message: new Set<(text: string) => void>(), close: new Set<() => void>() };
        open.set(id, (listeners = created));
        let messagesSinceDrain = 0;
        let unitsSinceDrain = 0;
        let draining: Promise<void> | undefined;
        const channel: Channel = {
          send(text) {
            server.send(id, text);
            messagesSinceDrain++;
            unitsSinceDrain += text.length;
            if (draining) return draining;
            // Let replay batch small frames without filling the native queue in one JS turn.
            if (messagesSinceDrain < 64 && unitsSinceDrain < 1024 * 1024) return;
            messagesSinceDrain = 0;
            unitsSinceDrain = 0;
            return draining = server.drain(id).finally(() => { draining = undefined; });
          },
          onMessage: (listener) => void created.message.add(listener),
          onClose: (listener) => void created.close.add(listener),
          close: () => server.close(id),
        };
        // Local clients show the pairing code; remote ones learn the address, since localhost is not this machine's to them.
        serve(host, channel, admit, { id: self, local: event.local, ...(event.local ? { pairing: feed } : { address: LanServer.address() ?? undefined }) });
      }
      if (text == null) {
        listeners.close.forEach((listener) => listener());
        open.delete(id);
      } else listeners.message.forEach((listener) => listener(text));
    }
  })();
  return { pairing, renew, secret };
}
