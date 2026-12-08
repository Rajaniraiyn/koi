// One `definePanel` per kind of panel; `kinds.tsx` registers them. Content gets `PanelProps`, never the dock's state,
// so kind modules import nothing of the dock and render standalone in previews.
import type { JSX } from "nsh/jsx-runtime";
import type { Host } from "../host";
import type { Panel } from "./kinds";
import type { Side } from "./layout";
import type { z } from "zod";
import { type keys } from "../lib/keys";

/** Where a panel shows: the workspace's machine, the workspace, and the session shown with it; none, the new session
 * (`draft`: which of the new sessions waiting, as its draft's key says). */
export type Where = { host: Host; workspace: string; session?: string; draft?: string };

/** What a panel's content gets: where it is, the panel (following it as it changes: a file at another line), and what it may do. */
export type PanelProps<P> = Where & {
  panel: P;
  /** Opens a panel in the workspace, or shows it where it is open (a file from the tree). */
  open: (panel: Panel) => void;
  /** Puts a panel in this one's place (the launcher's choice). */
  replace: (panel: Panel) => void;
  /** Names the panel's tab while it shows (a page's title, a shell's folder) over its own, `detail` its tooltip's second
   * line (the folder's whole path); `undefined` gives its own back. */
  retitle: (title?: string, detail?: string) => void;
  /** Closes the panel, as its tab's Close does (a shell that ended cleanly). */
  close: () => void;
  /** Says how it takes the keyboard focus (a shell's input) when asked to (Mod+`), while it shows; returns the undoing. */
  focusable: (focus: () => void) => () => void;
};

/** A tile of the launcher: a kind it offers to open. */
export type Tile<P> = {
  /** A line of what it shows. */
  hint: (where: Where) => string;
  /** The command whose keystroke opens it too, which the tile shows. */
  shortcut?: keyof typeof keys;
  /** Whether it can open here (no plan before the agent made one, no browser in a terminal); by default it can. */
  offered?: (where: Where) => boolean;
  /** Asks for a line of text in place first (Browser's address), which `panel` gets. */
  ask?: { label: string; placeholder: string; keyboard?: "url" };
  /** The panel it opens. */
  panel: (where: Where, asked: string) => P;
};

/** Rows the launcher lists under its tiles, under a heading: the session's subagents, the files its tools touched. */
type Suggestions<P> = { title: string; rows: { id: string; icon: string; title: string; detail?: string; panel: P }[] };

export type PanelKind<P extends { kind: string }> = {
  kind: P["kind"];
  /** What it is called: its launcher tile, the header of a compact bottom sheet of nothing else, its tab when it has no title of its own. */
  name: string;
  icon: string;
  /** What tells two panels of the kind apart (a file's path, a shell's id), in its key; none when a workspace has one (Files). */
  id?: (panel: P) => string | undefined;
  /** Its tab's title from what it shows (a file's name, a page's host); by default its name. */
  title?: (panel: P) => string;
  /** The dock it opens into when it is not in the layout; by default the right one. */
  side?: Side;
  /** What of a panel is kept between launches, and what is read back (what lives only while it shows, a turn's messages, is left out). */
  data: z.ZodType<P>;
  /** What it shows. */
  Content: (props: PanelProps<P>) => JSX.Element;
  /** It left its place for good (closed, replaced, its session's gone): what it holds outside its view (a shell) ends. */
  closed?: (panel: P, where: Where) => void;
  /** What the launcher offers to open of it. */
  tile?: Tile<P>;
  /** Panels of it the launcher lists, from what the session did. */
  suggest?: (where: Where) => Suggestions<P> | undefined;
};

export const definePanel = <P extends { kind: string }>(kind: PanelKind<P>) => kind;

/** The messages of the session shown while its machine lists it; none for the draft. */
export const messagesIn = (where: Where) =>
  where.session && where.host.sessions().some((session) => session.id === where.session) ? where.host.chat(where.session).messages : [];

export const newPanelId = () => Math.random().toString(36).slice(2, 10);
