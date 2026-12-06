// What a kind of panel is, as one definition: what it is called, its icon,
// how two panels of it are told apart, its tab's title, the dock it opens
// into, whether it is a session's own, its content, what it holds outside its
// view, and what the launcher offers of it. Each kind's module defines one
// (`definePanel`) and `kinds.tsx` registers it; the dock, the launcher and the
// workspace's panels (`index.ts`) read every kind through it, so a new panel
// is one new module and a line there.
//
// A panel's content gets where it shows and what it may do to the dock as
// props (`PanelProps`), never the dock's state itself, so a kind's module
// imports nothing of the dock and its content shows standalone in a preview.
import type { JSX } from "nsh/jsx-runtime";
import type { keys } from "../app/command-palette";
import type { Host } from "../host";
import type { Panel } from "./kinds";
import type { Side } from "./layout";

/** Where a panel shows: the workspace's machine, the workspace, and the session shown with it (none: the draft). */
export type Where = { host: Host; workspace: string; session?: string };

/** What a panel's content gets: where it is, the panel (following it as it changes: a file at another line), and what it may do. */
export type PanelProps<P> = Where & {
  panel: P;
  /** Opens a panel in the workspace, or shows it where it is open (a file from the tree). */
  open: (panel: Panel) => void;
  /** Puts a panel in this one's place (the launcher's choice). */
  replace: (panel: Panel) => void;
  /** Names the panel's tab while it shows (a page's title, a shell's) over its own; `undefined` gives its own back. */
  retitle: (title?: string) => void;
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
export type Suggestions<P> = { title: string; rows: { id: string; icon: string; title: string; detail?: string; panel: P }[] };

export type PanelKind<P extends { kind: string }> = {
  kind: P["kind"];
  /** What it is called: its launcher tile, the header of a phone's sheet of nothing else, its tab when it has no title of its own. */
  name: string;
  icon: string;
  /** What tells two panels of the kind apart (a file's path, a shell's id), in its key; none when a workspace has one (Files). */
  id?: (panel: P) => string | undefined;
  /** Its tab's title from what it shows (a file's name, a page's host); by default its name. */
  title?: (panel: P) => string;
  /** The dock it opens into when it is not in the layout; by default the right one. */
  side?: Side;
  /** It is a session's own (a subagent's work, a turn's changes): another session shown closes it. */
  sessionBound?: (panel: P) => boolean;
  /** What it shows. */
  Content: (props: PanelProps<P>) => JSX.Element;
  /** It left its workspace for good (closed, replaced, its session's gone): what it holds outside its view (a shell) ends. */
  closed?: (panel: P, where: Where) => void;
  /** What the launcher offers to open of it. */
  tile?: Tile<P>;
  /** Panels of it the launcher lists, from what the session did. */
  suggest?: (where: Where) => Suggestions<P> | undefined;
};

/** A kind of panel, for `kinds.tsx` to register. */
export const definePanel = <P extends { kind: string }>(kind: PanelKind<P>) => kind;

/** The messages of the session shown while its machine lists it; none for the draft. */
export const messagesIn = (where: Where) =>
  where.session && where.host.sessions().some((session) => session.id === where.session) ? where.host.chat(where.session).messages : [];

/** A fresh id for a panel that is one of many (a page, a shell, a launcher). */
export const newPanelId = () => Math.random().toString(36).slice(2, 10);
