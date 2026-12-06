// SSH machines as the registry reaches them (src/sync/machine.ts `Transport`): a link to the machine, shared with
// whatever else goes there (the Koi-over-SSH route reads the far Koi's rendezvous and streams to it over the same
// link), and a host here whose system is that machine (`sshSystem`). The harnesses are this machine's, untouched: they
// only see a sandbox.
import { z } from "zod";
import { createHost } from "../host";
import { agents, type Harnesses } from "../host/agents";
import { runsAgents } from "../lib/platform";
import { linesChannel } from "../sync/lines";
import type { ReachOptions, SshMachine, Transport } from "../sync/machine";
import type { Channel } from "../sync/rpc";
import { finished, type LinkOptions, type SshCommand, type SshLink, sshLink } from "./link";
import { sshSystem } from "./system";

const links = new Map<string, { opened: Promise<SshLink>; users: Set<{ retrying: boolean }> }>();

/**
 * The link to `target`, one per target for everyone who goes there (opened with the first one's `options`), closed when
 * its last user closes their handle. It is offline once none of its users still retries it (`setRetrying`).
 */
export async function linkTo(target: string, options: LinkOptions = {}): Promise<SshLink> {
  let entry = links.get(target);
  if (!entry) {
    const opened = sshLink(target, options);
    const made = { opened, users: new Set<{ retrying: boolean }>() };
    links.set(target, made);
    opened.catch(() => links.get(target) === made && links.delete(target));
    entry = made;
  }
  const shared = entry;
  const user = { retrying: true };
  shared.users.add(user);
  const link = await shared.opened.catch((error) => {
    shared.users.delete(user);
    throw error;
  });
  const unsubscribes = new Set<() => void>();
  let released = false;
  return {
    target,
    connection: link.connection,
    exec: link.exec,
    tty: link.tty,
    stream: link.stream,
    reopen: link.reopen,
    onClose(listener) {
      const unsubscribe = link.onClose(listener);
      unsubscribes.add(unsubscribe);
      return () => (unsubscribe(), unsubscribes.delete(unsubscribe));
    },
    setRetrying(retrying) {
      user.retrying = retrying;
      link.setRetrying([...shared.users].some((each) => each.retrying));
    },
    close() {
      if (released) return;
      released = true;
      for (const unsubscribe of unsubscribes) unsubscribe();
      shared.users.delete(user);
      if (shared.users.size) return;
      if (links.get(target) === shared) links.delete(target);
      link.close();
    },
  };
}

/** What the far Koi leaves for whoever reaches its machine (koi-lan's rendezvous, mode 0600): its port, secret and id. */
const rendezvousSchema = z.object({ port: z.number().int(), secret: z.string(), id: z.string() });
export type Rendezvous = z.infer<typeof rendezvousSchema>;

/** The rendezvous of the Koi running on `link`'s machine (`$XDG_STATE_HOME/koi/lan.json`); fails when none runs there. */
export async function readRendezvous(link: SshLink): Promise<Rendezvous> {
  const child = await link.exec(["sh", "-c", 'cat "${XDG_STATE_HOME:-$HOME/.local/state}/koi/lan.json"']);
  child.end();
  const { code, stdout } = await finished(child);
  const parsed = code === 0 ? rendezvousSchema.safeParse(parseJson(stdout.join("\n"))) : undefined;
  if (!parsed?.success) throw new Error(`Koi isn't running on ${link.target}`);
  return parsed.data;
}

/**
 * A channel to the Koi running on `target` (the Koi-over-SSH route): koi-lan on that machine's loopback, as `KOI/1`
 * lines over `ssh -W` on the shared link, with the secret its rendezvous holds. The channel holds its handle on the
 * link: closed, it lets the link go.
 */
export async function koiRoute(target: string, options: LinkOptions = {}): Promise<{ channel: Channel; secret: string }> {
  const link = await linkTo(target, options);
  try {
    const { port, secret } = await readRendezvous(link);
    const channel = linesChannel(await link.stream("127.0.0.1", port));
    channel.onClose(link.close);
    return { channel, secret };
  } catch (error) {
    link.close();
    throw error;
  }
}

/** How long a probe keeps its link: the machine added after it reuses the sign-in rather than asking again. */
const probeKeeps = 60_000;

/** Whether Koi runs on `target` (its rendezvous is there and reads): what the Add machine dialog offers first. Fails as `linkTo` does. */
export async function probeKoi(target: string, options: LinkOptions = {}): Promise<boolean> {
  const link = await linkTo(target, options);
  try {
    await readRendezvous(link);
    return true;
  } catch {
    return false;
  } finally {
    setTimeout(link.close, probeKeeps);
  }
}

/**
 * SSH machines, each a host here over its link (`controlDir`: where its socket goes, for tests). `retry` (given to
 * `reach` by the registry): what the host's Retry calls, so the registry's own retry (backoff, state) runs; without it
 * Retry reopens the link itself. `reconnect` takes an optional `signIn`, for a sign-in after the link was lost.
 */
export function sshTransport({ ssh, harnesses = agents, controlDir }: { ssh?: SshCommand; harnesses?: Harnesses; controlDir?: string } = {}) {
  return {
    available: runsAgents,
    async reach(machine, { signIn, retry }: ReachOptions & { retry?(): void } = {}) {
      const link = await linkTo(machine.target, { signIn, ssh, controlDir });
      const system = await sshSystem(link).catch((error) => {
        link.close();
        throw error;
      });
      // No `signIn`: the registry's retries ask nothing (BatchMode) and may fail with `SignInRequired`; the user's
      // Sign in passes one, and the same host carries on over the link it reopens.
      const reconnect = (options?: Pick<ReachOptions, "signIn">) => link.reopen(options);
      const host = createHost(machine.id, machine.name, harnesses, system);
      return {
        host: {
          ...host,
          connection: link.connection,
          connected: () => link.connection() === "connected",
          retry: () => (retry ? retry() : void reconnect().catch(() => {})),
          close: link.close,
        },
        onClose: (listener) => void link.onClose(listener),
        reconnect,
        setRetrying: link.setRetrying,
        close: link.close,
      };
    },
  } satisfies Transport<SshMachine>;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
