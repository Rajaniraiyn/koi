// The machines a device has paired with: their saved tokens, their mirrors, and how each reconnects. A lost
// connection is tried again after a jittered wait doubling from a second (`backoff`), a bounded number of times:
// meanwhile the mirror is `reconnecting` and what is sent waits for it; once the tries run out it is `offline` and what
// is sent fails at once, until the user (or the app coming back, the network returning, the machine waking) tries
// again. A machine that refuses the token (it forgot this device) is `unpaired`: it stays listed, is never tried again, and
// waits for a new code (`pair`) or to be forgotten.
import { signal } from "nsh";
import { z } from "zod";
import { messageOf } from "../lib/errors";
import { type Channel, connect, type Mirror, refused } from ".";

/** A machine paired with: where it is, and the token it gave this device. */
export const pairingSchema = z.object({ address: z.string(), token: z.string() });
export type Pairing = z.infer<typeof pairingSchema>;
/** Where the pairings are kept: a `persisted` signal fits. `loaded` resolves once the kept ones are in. */
export type PairingStore = { (): Pairing[]; set(next: Pairing[]): void; loaded: Promise<void> };
/** A paired machine as known now: its mirror once it connected, why the last try failed, whether it is still tried, and whether it refused the token. */
export type Remote = { host?: Mirror; error?: string; retrying?: boolean; unpaired?: boolean };

/** How many times a lost machine is tried again before it shows offline (about a minute of waits). */
const maxAttempts = 6;

/** The delay before the next try: 1 s doubling to 30 s, between half and all of it. */
export const backoff = (attempt: number) => Math.min(30_000, 1000 * 2 ** Math.max(0, attempt - 1)) * (0.5 + Math.random() / 2);

export function pairedMachines(options: {
  /** A channel to the Koi at `address`. */
  open(address: string): Promise<Channel>;
  store: PairingStore;
  /** Whether the network is up: without it, a lost machine is offline at once. */
  online?(): boolean;
  delay?(attempt: number): number;
  attempts?: number;
}) {
  const { store, attempts = maxAttempts, delay = backoff, online = () => true } = options;
  const remotes = signal<Record<string, Remote>>({});
  /** Whether the saved pairings have loaded (and their machines are being reached). */
  const restored = signal(false);
  const update = (address: string, change: Remote) => remotes.update((all) => ({ ...all, [address]: { ...all[address], ...change } }));
  const saved = (address: string) => store().find((pairing) => pairing.address === address);
  /** Per machine, the tries since it was last connected, and the next one's timer. */
  const retries = new Map<string, { attempt: number; timer?: ReturnType<typeof setTimeout> }>();
  /** The connections being made, so one machine is never reached twice at once. */
  const connecting = new Map<string, Promise<Mirror>>();

  async function open(address: string, secret: string, known?: Mirror) {
    const channel = await options.open(address);
    if (!known) return connect(channel, secret, { retry: () => void retryNow(address).catch(() => {}) });
    await known.reconnect(channel);
    return known;
  }

  /** `secret`: a pairing code (`pairing`: a new mirror), else the token, with which the mirror this device has reconnects. */
  function reach(address: string, secret: string, pairing = false) {
    const already = connecting.get(address);
    if (already && !pairing) return already;
    const known = pairing ? undefined : remotes()[address]?.host;
    const reaching = open(address, secret, known).then(
      (host) => {
        retries.delete(address);
        if (host !== known) host.onClose(() => remotes()[address]?.host === host && schedule(address));
        if (pairing) remotes()[address]?.host?.close();
        update(address, { host, error: undefined, retrying: false, unpaired: false });
        return host;
      },
      (error: unknown) => {
        update(address, { error: messageOf(error) });
        throw error;
      },
    );
    connecting.set(address, reaching);
    const done = () => connecting.get(address) === reaching && connecting.delete(address);
    reaching.then(done, done);
    return reaching;
  }

  /** The next try after a lost connection or a failed try, until they run out: then it is offline. */
  function schedule(address: string) {
    const state = retries.get(address) ?? { attempt: 0 };
    retries.set(address, state);
    clearTimeout(state.timer);
    const retrying = state.attempt < attempts && online();
    remotes()[address]?.host?.setRetrying(retrying);
    update(address, { retrying });
    if (retrying) state.timer = setTimeout(() => void tryOnce(address).catch(() => {}), delay(++state.attempt));
  }

  /** Reaches `address` with its saved token; a failure schedules the next try, unless the machine refused the token: that one is unpaired. */
  async function tryOnce(address: string) {
    const pairing = saved(address);
    if (!pairing) throw new Error(`Not paired with ${address}`);
    try {
      return await reach(address, pairing.token);
    } catch (error) {
      if (refused(error)) {
        retries.delete(address);
        const host = remotes()[address]?.host;
        update(address, { host: undefined, unpaired: true, retrying: false });
        host?.close();
      } else if (saved(address)) schedule(address);
      throw error;
    }
  }

  /** Tries `address` again now, with a fresh round of tries after it. */
  function retryNow(address: string) {
    const refusal = remotes()[address];
    if (refusal?.unpaired) return Promise.reject(new Error(refusal.error ?? `${address} no longer knows this device`));
    clearTimeout(retries.get(address)?.timer);
    retries.delete(address);
    const host = remotes()[address]?.host;
    if (host?.connected()) return Promise.resolve(host);
    host?.setRetrying(true);
    update(address, { retrying: true });
    return tryOnce(address);
  }

  // Saved pairings load once; a pairing made before they did (a link that launched the app) joins them, never drops them.
  const loaded = store.loaded.then(() => {
    const [kept, made] = [store(), remotes()];
    restored.set(true);
    for (const { address } of kept) if (!made[address]) retryNow(address).catch(() => {});
  });

  return {
    pairings: store,
    remotes,
    restored,
    loaded,
    /** Pairs with the host at `address` (`ip:port`), shown with its code on that desktop. */
    async pair(address: string, code: string) {
      const host = await reach(address, code, true);
      await loaded;
      store.set([...store().filter((pairing) => pairing.address !== address), { address, token: host.token }]);
      return host;
    },
    retryNow,
    /** Tries every machine not connected now: the app came back, the network returned, or the machine woke. */
    retryAll() {
      for (const { address } of store()) if (!remotes()[address]?.host?.connected() && !remotes()[address]?.unpaired && !connecting.has(address)) retryNow(address).catch(() => {});
    },
    /** Every machine still waiting for a try is offline now: the network went. */
    goneOffline() {
      for (const [address, state] of retries) {
        clearTimeout(state.timer);
        state.attempt = attempts;
        schedule(address);
      }
    },
    async forget(address: string) {
      clearTimeout(retries.get(address)?.timer);
      retries.delete(address);
      remotes()[address]?.host?.close();
      remotes.update(({ [address]: _, ...rest }) => rest);
      await loaded;
      store.set(store().filter((pairing) => pairing.address !== address));
    },
  };
}
