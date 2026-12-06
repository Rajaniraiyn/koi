// The session's side panels, as T3 Code's right panel and VS Code's docks: what
// the agent's work points at, opened beside the conversation instead of in
// another app. A file's preview, the workspace's changes, a web page, a
// terminal, a subagent's transcript, the agent's plan. Each session keeps its own panels and their
// arrangement (a `DockArea` layout whose center is the conversation), in memory
// for as long as the app runs; on phones the same layout shows as nsh's compact
// dock: the panels in a drawer and a sheet over the conversation. This module is
// the contract: what a panel is, its key, opening one, and the shown session's
// dock's commands (toggling its docks), which `dock.tsx` draws and carries out.
import { signal, windowSize } from "nsh";
import type { DockAreaLayout, DockNode } from "nsh/base";
import type { Host } from "../host";
import { phone } from "../nav";

/** What a panel shows. */
export type Panel =
  /** A file of the session's machine, at `line` when given: text, Markdown, an image. */
  | { kind: "file"; path: string; line?: number }
  /** The workspace's uncommitted changes (`git diff`), at `path` when given; with `turn`, only what that turn's tool calls changed. */
  | { kind: "changes"; path?: string; turn?: string }
  /** A web page (a dev server's preview, a link from a reply). */
  | { kind: "browser"; url: string; id: string }
  /** A shell in the workspace, on the session's machine. */
  | { kind: "terminal"; id: string }
  /** A subagent's work: the tool call that started it (Claude's Task/Agent, Codex's collab agents). */
  | { kind: "subagent"; toolCallId: string }
  /** The agent's to-do list (Claude's TodoWrite, Codex's plan), its latest, live. */
  | { kind: "plan" };

/** Whether `panel` is of `kind`. */
export const isKind = <K extends Panel["kind"]>(panel: Panel | undefined, kind: K): panel is Extract<Panel, { kind: K }> => panel?.kind === kind;

/** The conversation's key in the layout: the center's one panel, never closed. */
export const conversationKey = "conversation";

/** A panel's key in the layout: unique per thing shown, so opening it again shows the one there. */
export function keyOf(panel: Panel): string {
  switch (panel.kind) {
    case "file":
      return `file:${panel.path}`;
    case "changes":
      return panel.turn ? `changes:${panel.turn}` : "changes";
    case "browser":
      return `browser:${panel.id}`;
    case "terminal":
      return `terminal:${panel.id}`;
    case "subagent":
      return `subagent:${panel.toolCallId}`;
    case "plan":
      return "plan";
  }
}

/** The docks panels open into: the right one beside the conversation, the bottom one under it (terminals, as VS Code's). */
export type Side = "right" | "bottom";
/** Where a panel opens the first time: a terminal in the bottom dock, everything else in the right one. */
export const sideOf = (panel: Panel): Side => (panel.kind === "terminal" ? "bottom" : "right");

/** One session's panels: their arrangement and what each key shows. */
export type SessionPanels = { layout: DockAreaLayout; panels: Record<string, Panel> };

/** Each host object's number: a machine and its mirror in one process (the same name) keep their panels apart. */
const hostIds = new WeakMap<Host, number>();
let hosts = 0;
function hostId(host: Host) {
  const known = hostIds.get(host);
  if (known) return known;
  hostIds.set(host, ++hosts);
  return hosts;
}
const sessionKey = (host: Host, id: string) => `${hostId(host)}\n${id}`;

/** The conversation alone; the docks are made as panels open into them. */
export const initialLayout = (): DockAreaLayout => ({ center: { type: "tabs", panels: [conversationKey] } });

/**
 * A new dock's size across its edge: T3 Code's right panel and VS Code's panel on the desktops; on a phone the drawer
 * leaves a strip of the conversation beside it (as Android's modal side sheet does) and the sheet most of the screen.
 */
export function dockSize(side: Side) {
  const window = windowSize();
  if (phone) return side === "right" ? Math.max(window.width - 48, 280) : Math.round(window.height * 0.6);
  return side === "right" ? 440 : 260;
}

const all = signal<Record<string, SessionPanels>>({});

/** A session's panels (reactive). */
export const panelsOf = (host: Host, id: string): SessionPanels => all()[sessionKey(host, id)] ?? { layout: initialLayout(), panels: {} };

/** Replaces a session's panels: the dock's every layout change, restoring, closing. */
export function setPanels(host: Host, id: string, next: SessionPanels) {
  all.update((current) => ({ ...current, [sessionKey(host, id)]: next }));
}

/** The panels' keys in a part of the layout, in order. */
export const keysIn = (node: DockNode | null | undefined): string[] => (!node ? [] : node.type === "tabs" ? node.panels : node.children.flatMap(keysIn));

/** `node` with the group holding `key` showing it; undefined when `key` is not in it. */
function reveal(node: DockNode, key: string): DockNode | undefined {
  if (node.type === "tabs") {
    const index = node.panels.indexOf(key);
    return index < 0 ? undefined : { ...node, activeIndex: index };
  }
  for (const [index, child] of node.children.entries()) {
    const shown = reveal(child, key);
    if (shown) return { ...node, children: node.children.map((each, at) => (at === index ? shown : each)) };
  }
  return undefined;
}

/** `node` with `key` added to its first group, after its tabs, and shown. */
function append(node: DockNode, key: string): DockNode {
  if (node.type === "tabs") return { ...node, panels: [...node.panels, key], activeIndex: node.panels.length };
  const [first, ...rest] = node.children;
  return first ? { ...node, children: [append(first, key), ...rest] } : { type: "tabs", panels: [key] };
}

/**
 * `layout` showing `key`: where it is (its group showing it, its dock open), else added to the dock for `side`, made
 * if there is none, and open. A pure edit of the layout, so a session not on screen opens there too. It keeps the
 * nodes' ids, which `dock.tsx` makes sure the layout has (see there).
 */
export function showIn(layout: DockAreaLayout, key: string, side: Side): DockAreaLayout {
  const center = reveal(layout.center, key);
  if (center) return { ...layout, center };
  for (const placement of ["right", "bottom"] as const) {
    const dock = layout[placement];
    const shown = dock && reveal(dock.layout, key);
    if (dock && shown) return { ...layout, [placement]: { ...dock, layout: shown, open: true } };
  }
  const dock = layout[side];
  return { ...layout, [side]: dock ? { ...dock, layout: append(dock.layout, key), open: true } : { layout: { type: "tabs", panels: [key] }, size: dockSize(side) } };
}

/** A request to show a panel, which the dock of the session takes up: on a phone or in a narrow pane it presents the panel's drawer or sheet. */
export type PanelRequest = { host: Host; session: string; key: string; seq: number };
let seq = 0;
/** The latest request; `dock.tsx` shows the panel, and compactly presents the drawer or sheet that holds it. */
export const requested = signal<PanelRequest>();

/** Opens `panel` beside the session's conversation, or shows it where it is already open (a file again at another line). */
export function openPanel(host: Host, session: string, panel: Panel) {
  const key = keyOf(panel);
  const current = panelsOf(host, session);
  setPanels(host, session, { layout: showIn(current.layout, key, sideOf(panel)), panels: { ...current.panels, [key]: panel } });
  requested.set({ host, session, key, seq: ++seq });
}

/** A fresh id for a browser or terminal panel. */
export const newPanelId = () => Math.random().toString(36).slice(2, 10);

/**
 * Titles panels give themselves while they show (a page's title, a subagent's task), over the one `dock.tsx` derives
 * from the panel (the file's name, the page's host), by session and key.
 */
const titles = signal<Record<string, string>>({});
export const panelTitle = (host: Host, session: string, key: string): string | undefined => titles()[`${sessionKey(host, session)}\n${key}`];
export function setPanelTitle(host: Host, session: string, key: string, title: string | undefined) {
  const at = `${sessionKey(host, session)}\n${key}`;
  titles.update(({ [at]: _, ...rest }) => (title ? { ...rest, [at]: title } : rest));
}

/** The shown session's dock, while it is on screen: whether each dock shows now, and toggling it (`dock.tsx`). */
export type DockControls = { host: Host; session: string; shown: (side: Side) => boolean; toggle: (side: Side) => void };
export const dockControls = signal<DockControls>();

/** Whether the shown session's dock at `side` shows (the header's toggles). */
export const dockShown = (side: Side) => dockControls()?.shown(side) ?? false;

/**
 * Shows or hides the shown session's dock at `side` (Mod+Alt+B, Mod+J). An empty one opens with what it is for: the
 * right dock with the changes (T3 Code's diff), the bottom dock with a new terminal.
 */
export function toggleDock(side: Side) {
  const dock = dockControls();
  if (!dock) return;
  if (keysIn(panelsOf(dock.host, dock.session).layout[side]?.layout).length) return dock.toggle(side);
  openPanel(dock.host, dock.session, side === "bottom" ? { kind: "terminal", id: newPanelId() } : { kind: "changes" });
}

/** Opens a panel in the shown session (the palette's Show changes, New terminal, Open browser). */
export function openInShown(panel: Panel) {
  const dock = dockControls();
  if (dock) openPanel(dock.host, dock.session, panel);
}
