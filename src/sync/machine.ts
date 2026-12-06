// The machines a device drives, as data: what is kept of each, how it is reached, and where its connection is.
//
// Two kinds compose the same primitives. A `koi` machine runs Koi: its host is mirrored here (`connect`) over a
// `Channel`, whichever route carries it (`lan`: koi-lan's WebSocket at an address, a Tailscale one too; `ssh`: koi-lan
// on the far machine's loopback, through an SSH link; `here`: koi-lan on this machine's loopback, another Koi here
// running its agents). An `ssh` machine runs only its programs (ssh, git, claude, codex): its host runs here
// (`createHost`) over an SSH link to it (`sshSystem`). This machine is neither: its host runs here over `localSystem`,
// never kept in the list, and shown first.
//
// A transport (`Transport`) reaches one kind of machine; the registry (registry.ts) keeps the list, reaches each
// through its kind's transport, and retries it with backoff.
import type { Accessor } from "nsh";
import { z } from "zod";
import type { Host } from "../host";
import type { Pty } from "../native/pty";

/**
 * One way to a Koi: koi-lan at `address` (`ip:port`, a name), koi-lan on `target`'s loopback over SSH, or koi-lan on
 * this machine's own loopback (`here`: another Koi on this machine runs its agents). The last two bring the secret that
 * Koi left in its rendezvous file, read each time.
 */
export const routeSchema = z.discriminatedUnion("via", [
  z.object({ via: z.literal("lan"), address: z.string() }),
  z.object({ via: z.literal("ssh"), target: z.string() }),
  z.object({ via: z.literal("here") }),
]);
export type Route = z.infer<typeof routeSchema>;

/**
 * A machine kept on this device. `id`: a Koi's own (its hello's: the same Koi over several routes is one machine), an
 * SSH machine's `ssh:<target>`. `token`: what a Koi gave this device when it paired (none over SSH: the secret the far
 * Koi leaves in its rendezvous file is read each time). `target`: an SSH destination (`~/.ssh/config`'s `Host`, or
 * `user@host[:port]`).
 */
export const machineSchema = z.discriminatedUnion("kind", [
  z.object({ id: z.string(), kind: z.literal("koi"), name: z.string(), routes: z.array(routeSchema).min(1), token: z.string().optional() }),
  z.object({ id: z.string(), kind: z.literal("ssh"), name: z.string(), target: z.string() }),
]);
export type Machine = z.infer<typeof machineSchema>;
export type KoiMachine = Extract<Machine, { kind: "koi" }>;
export type SshMachine = Extract<Machine, { kind: "ssh" }>;

/** An SSH machine's id. */
export const sshId = (target: string) => `ssh:${target}`;

/**
 * Where a machine is now: its host once reached, why the last try failed, whether it is still tried, whether it
 * refused its token (`unpaired`: it waits for a new code), and whether SSH wants the user to sign in (`signIn`; with
 * the terminal ssh asks in while a sign-in runs).
 */
export type MachineState = { host?: Host; error?: string; retrying?: boolean; unpaired?: boolean; signIn?: { terminal?: Pty } };

/** Thrown by a transport whose machine refused it without the user: SSH asked for a password, a passphrase, a host key. */
export class SignInRequired extends Error {
  constructor(target: string) {
    super(`${target} asks you to sign in`);
    this.name = "SignInRequired";
  }
}

/** A machine reached: its host, and the connection under it. */
export type Reached = {
  host: Host;
  /** What the machine gave this device to reach it again (a Koi's lasting token, when it was paired over its network). */
  token?: string;
  /** Calls `listener` whenever the connection under it closes (it is lost: the registry retries). */
  onClose(listener: () => void): void;
  /** Takes the connection up again, the same `host` carrying on over it (signing in through `options.signIn` if it must). */
  reconnect(options?: Pick<ReachOptions, "signIn">): Promise<void>;
  /** Whoever retries it says whether it still does (the host's calls wait) or gave up (they fail at once). */
  setRetrying(retrying: boolean): void;
  /** Closes it for good. */
  close(): void;
};

/** How a transport is asked to reach a machine. */
export type ReachOptions = {
  /** A Koi's pairing code, or its token (the machine's own when none is given). */
  secret?: string;
  /**
   * Lets the user sign in, in `terminal` (ssh's prompt): without it the transport fails with `SignInRequired` rather
   * than ask. Told `undefined` once the sign-in is over.
   */
  signIn?(terminal?: Pty): void;
  /** What the host's Reconnect does (`Host.retry`): whoever keeps the machine tries it again. */
  retry?(): void;
};

/** Reaches one kind of machine. `available`: whether this device can (an SSH machine needs a desktop that runs agents). */
export type Transport<M extends Machine> = { available: boolean; reach(machine: M, options?: ReachOptions): Promise<Reached> };
export type Transports = { [K in Machine["kind"]]: Transport<Extract<Machine, { kind: K }>> };

/** Where the machines are kept: a `persisted` signal fits. `loaded` resolves once the kept ones are in. */
export type MachineStore = Accessor<Machine[]> & { set(next: Machine[]): void; loaded: Promise<void> };

/** What older Kois kept ("pairings": a list of addresses and tokens) as machines, each a Koi known by its address until its hello names it. */
export const pairingsSchema = z.array(z.object({ address: z.string(), token: z.string() }));
export const fromPairings = (pairings: z.infer<typeof pairingsSchema>): Machine[] =>
  pairings.map(({ address, token }) => ({ id: `lan:${address}`, kind: "koi", name: address, routes: [{ via: "lan", address }], token }));

/**
 * A machine as the app lists it (`machines()`): this one (`this`: its own host, here), a Koi, or an SSH machine; its
 * name, where it is (a Koi's address or SSH target, for its row's detail), and its state.
 */
export type MachineEntry = { id: string; kind: "this" | Machine["kind"]; name: string; where?: string; state: MachineState };

/** How an SSH machine is driven: its programs, from a host here (`system`), or the Koi running there (`koi`). */
export type SshMode = "system" | "koi";
