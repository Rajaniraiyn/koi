// The machines a delegated run can be on, by host id. The app hands over its own lookup (`app/machines.ts`); a preview
// or a test hands over fakes. Kept apart from the machine registry so the conversation and its panels never start one.
import { signal } from "nsh";
import type { Host } from "../host";
import { thisHost } from "../host/storage";

type Lookup = (hostId: string) => Host | undefined;

const lookup = signal<Lookup>(() => undefined);

/** The host of `hostId` while this device reaches it, read reactively. */
export const remoteHost = (hostId: string) => lookup()(hostId);

/** Where `remoteHost` looks from now on. */
export const useRemoteHosts = (find: Lookup) => lookup.update(() => find);

/** How a machine stands from this device: asked now (`connected`), given up on (`offline`), or not one it knows (`unlisted`). */
export type Reach = "connected" | "offline" | "unlisted";

/**
 * The machine a delegated run is on, as one answer for the card, the panel's header and its body. A run's `hostId` is the
 * delegating host's own word for it: `this` is the host that holds the session (this device's own, or the one a phone
 * mirrors), else the id of a paired machine, which this device may not have paired itself (`unlisted`: the record's own
 * `link` is then all that says whether it is out of reach, and the child cannot be read from here).
 */
export function machineOf(session: Host | undefined, hostId: string): { host?: Host; reach: Reach } {
  const host = hostId === thisHost ? session : (remoteHost(hostId) ?? (session?.id === hostId ? session : undefined));
  if (!host) return { reach: "unlisted" };
  return { host, reach: host.connection?.() === "offline" ? "offline" : "connected" };
}
