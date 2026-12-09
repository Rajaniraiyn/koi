// Machines as data. A `koi` machine's host is mirrored here over a `Channel` (routes: `lan` WebSocket, `ssh` to the far
// loopback, `here` another Koi on this machine). An `ssh` machine only runs programs; its host runs here over an SSH link.
import type { Accessor } from "nsh";
import { z } from "zod";
import type { Host } from "../host";
import type { Pty } from "../native/pty";

/** One way to a Koi: koi-lan at `address`, on `target`'s loopback over SSH, or on this machine's loopback (`here`). The last two read the secret from the Koi's rendezvous file each time. */
const routeSchema = z.discriminatedUnion("via", [
  z.object({ via: z.literal("lan"), address: z.string() }),
  z.object({ via: z.literal("ssh"), target: z.string() }),
  z.object({ via: z.literal("here") }),
]);
export type MachineRoute = z.infer<typeof routeSchema>;

/** A kept machine. `id`: a Koi's own hello id (one machine across routes) or `ssh:<target>`. `token`: given at pairing (none over SSH). `target`: `~/.ssh/config` Host or `user@host[:port]`. */
export const machineSchema = z.discriminatedUnion("kind", [
  z.object({ id: z.string(), kind: z.literal("koi"), name: z.string(), routes: z.array(routeSchema).min(1), token: z.string().optional() }),
  z.object({ id: z.string(), kind: z.literal("ssh"), name: z.string(), target: z.string() }),
]);
export type Machine = z.infer<typeof machineSchema>;
export type KoiMachine = Extract<Machine, { kind: "koi" }>;
export type SshMachine = Extract<Machine, { kind: "ssh" }>;

export const sshId = (target: string) => `ssh:${target}`;

/** The id a Koi is kept under until its hello names it. */
export function routeId(route: MachineRoute): string {
  switch (route.via) {
    case "lan":
      return `lan:${route.address}`;
    case "ssh":
      return `koi-ssh:${route.target}`;
    case "here":
      return "here";
  }
}

/** The install a kept Koi is: its hello's id, once one named it; none while it is kept under a route's id (any Koi there will do). */
export const installOf = (machine: KoiMachine): string | undefined => (machine.routes.some((route) => routeId(route) === machine.id) ? undefined : machine.id);

/** `unpaired`: the machine refused the token and waits for a new code. `signIn.terminal`: where ssh asks while a sign-in runs. */
export type MachineState = { host?: Host; error?: string; retrying?: boolean; unpaired?: boolean; signIn?: { terminal?: Pty } };

/** Thrown by a transport whose machine refused it without the user: SSH asked for a password, a passphrase, a host key. */
export class SignInRequired extends Error {
  constructor(target: string) {
    super(`${target} asks you to sign in`);
    this.name = "SignInRequired";
  }
}

export type Reached = {
  host: Host;
  /** A Koi's lasting token, when paired over its network. */
  token?: string;
  /** Calls `listener` whenever the connection closes (the registry retries). */
  onClose(listener: () => void): void;
  /** Takes the connection up again; the same `host` carries on. */
  reconnect(options?: Pick<ReachOptions, "signIn">): Promise<void>;
  /** Whether it is still retried (calls wait) or given up (calls fail at once). */
  setRetrying(retrying: boolean): void;
  close(): void;
};

export type ReachOptions = {
  /** A pairing code or token; the machine's own token when absent. */
  secret?: string;
  /** Lets the user sign in in `terminal`; without it the transport fails with `SignInRequired`. Called with no terminal once over. */
  signIn?(terminal?: Pty): void;
  /** Backs `Host.retry`. */
  retry?(): void;
};

/** Reaches one kind of machine. `available`: whether this device can (an SSH machine needs a desktop that runs agents). */
export type Transport<M extends Machine> = { available: boolean; reach(machine: M, options?: ReachOptions): Promise<Reached> };
export type Transports = { [K in Machine["kind"]]: Transport<Extract<Machine, { kind: K }>> };

/** `loaded` resolves once the kept machines are in. */
export type MachineStore = Accessor<Machine[]> & { set(next: Machine[]): void; loaded: Promise<void> };

/** `where`: a Koi's address or SSH target, for the row's detail. */
export type MachineEntry = { id: string; kind: "this" | Machine["kind"]; name: string; where?: string; state: MachineState };

export type SshMode = "system" | "koi";
