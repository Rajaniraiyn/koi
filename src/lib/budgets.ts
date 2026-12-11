// How much a session may hold live, by where its data comes from (the source axis), never by the device. A host on this
// machine reads its own store at a few milliseconds a page; a host over the wire (a paired machine, SSH, a relay) pays a
// round trip and its bytes for each, so it holds less and draws less upfront. A phone holds no store of its own, so it
// gets the wire's budgets because its every host is remote, not because it is a phone.
import type { Host } from "../host";
import { cells } from "./traits";

/** Whether `host`'s data crosses the wire: a remote host has a connection; this machine's has none. */
export const overWire = (host: Host) => host.connection !== undefined;

export type Budgets = {
  /** Chats kept loaded after their last view left. */
  warmChats: number;
  /** The bytes of messages those chats hold (as the host holds them, previews for what the store kept apart), together: the oldest leave first. */
  heldBytes: number;
  /** The most steps a tool group opens by default; a longer one draws as its summary row until opened. */
  groupOpen: number;
  /** What is kept, of the two above, while the app is out of sight (`lifecycle() === "background"`): nobody is looking, so only the chat last left stays, and
   * what goes is read again, or one resume away, when the app shows. At most `warmChats` and `heldBytes`. */
  away: { warmChats: number; heldBytes: number };
  /** Browser pages that stay mounted while hidden, in all conversations together (the last shown); a page in front is
   * always mounted, and the rest are built again at their address (`panels/pages.ts`). */
  parkedPages: number;
  /** Tabs of a panel group, besides the one in front, kept mounted but frozen (`PanelProps.shown`, `lib/freeze.ts`): the
   * last shown, so a switch back is one update, not a mount. */
  keepTabs: number;
  /** Tabs mounted frozen ahead of a switch, as the pointer rests on one, the keyboard focus reaches it, or it sits beside the tab in front. */
  prewarm: number;
};

const local: Budgets = { warmChats: 6, heldBytes: 48 * 1024 * 1024, away: { warmChats: 1, heldBytes: 8 * 1024 * 1024 }, groupOpen: 8, parkedPages: 3, keepTabs: 3, prewarm: 2 };
const wire: Budgets = { warmChats: 2, heldBytes: 16 * 1024 * 1024, away: { warmChats: 1, heldBytes: 4 * 1024 * 1024 }, groupOpen: 4, parkedPages: 1, keepTabs: 1, prewarm: 1 };

/** The budgets for data from `host`, or from over the wire when `remote`. A terminal's cells draw every row as text, so
 * they open no more than the wire's (platform class). */
export function budgetsFor(source: Host | { remote: boolean }): Budgets {
  const remote = "remote" in source ? source.remote : overWire(source);
  const base = remote ? wire : local;
  return cells ? { ...base, groupOpen: wire.groupOpen, parkedPages: wire.parkedPages, keepTabs: wire.keepTabs } : base;
}
