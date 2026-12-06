// A workspace's panels, as T3 Code's right panel and VS Code's docks: what the
// agent's work points at, opened beside the conversation instead of in another
// app. A file's preview, the workspace's files, its changes, a web page, a
// terminal, a subagent's transcript, the agent's plan, and the launcher an empty
// dock or a new tab shows. The conversation is a panel too: the one session shown
// (or the new session's draft), wherever the user put it.
//
// The panels and their arrangement (a `DockAreaLayout`) belong to the workspace,
// not to a session, in memory for as long as the app runs: another session of
// the same workspace finds its terminals, pages and files as they were, and one
// of another workspace brings that workspace's. T3 Code and opencode keep them
// per thread; a workspace's shells and dev servers outlive any one session, as
// VS Code's terminals outlive its chats. What is a session's own (a subagent's
// transcript, a turn's changes) closes when another session shows; the plan
// follows the session shown, as the conversation does. On phones the same layout
// shows as nsh's compact dock: the panels in a drawer and a sheet over the
// conversation. This module is the contract: what a panel is, its key, opening
// one, and the dock on screen's commands, which `dock.tsx` draws and carries out.
import { signal, windowSize } from "nsh";
import type { DockAreaLayout, DockNode } from "nsh/base";
import type { Host } from "../host";
import { phone } from "../lib/platform";

/** What a panel shows. */
export type Panel =
  /** A file of the workspace's machine, at `line` when given: text, Markdown, an image. */
  | { kind: "file"; path: string; line?: number }
  /** The workspace's files, as a tree. */
  | { kind: "files" }
  /** The workspace's uncommitted changes (`git diff`), at `path` when given; with `turn`, only what that turn's tool calls changed. */
  | { kind: "changes"; path?: string; turn?: string }
  /** A web page (a dev server's preview, a link from a reply). */
  | { kind: "browser"; url: string; id: string }
  /** A shell in the workspace, on its machine. */
  | { kind: "terminal"; id: string }
  /** A subagent's work: the tool call that started it (Claude's Task/Agent, Codex's collab agents). */
  | { kind: "subagent"; toolCallId: string }
  /** The agent's to-do list (Claude's TodoWrite, Codex's plan), its latest, live. */
  | { kind: "plan" }
  /** What to open in its place: an empty dock's, a new tab's. */
  | { kind: "launcher"; id: string };

/** Whether `panel` is of `kind`. */
export const isKind = <K extends Panel["kind"]>(panel: Panel | undefined, kind: K): panel is Extract<Panel, { kind: K }> => panel?.kind === kind;

/** A session's own panels: another session shown closes them. */
export const sessionBound = (panel: Panel) => panel.kind === "subagent" || (panel.kind === "changes" && !!panel.turn);

/** The conversation's key in the layout: the session shown, or the draft; never closed. */
export const conversationKey = "conversation";

/** A panel's key in the layout: unique per thing shown, so opening it again shows the one there. */
export function keyOf(panel: Panel): string {
  switch (panel.kind) {
    case "file":
      return `file:${panel.path}`;
    case "files":
      return "files";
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
    case "launcher":
      return `launcher:${panel.id}`;
  }
}

/** The docks panels open into: the right one beside the conversation (VS Code's secondary sidebar), the bottom one under it. */
export type Side = "right" | "bottom";
/** Where a panel can open: a dock, or the center (an empty one's launcher). */
export type Placement = Side | "center";
/** Where a panel opens when it is not in the layout: a terminal in the bottom dock, everything else in the right one. */
export const sideOf = (panel: Panel): Side => (panel.kind === "terminal" ? "bottom" : "right");

/** One workspace's panels: their arrangement, what each key shows, and the session they were last shown with. */
export type WorkspacePanels = { layout: DockAreaLayout; panels: Record<string, Panel>; session?: string };

/** Each host object's number: a machine and its mirror in one process (the same name) keep their panels apart. */
const hostIds = new WeakMap<Host, number>();
let hosts = 0;
function hostId(host: Host) {
  const known = hostIds.get(host);
  if (known) return known;
  hostIds.set(host, ++hosts);
  return hosts;
}
const workspaceKey = (host: Host, workspace: string) => `${hostId(host)}\n${workspace}`;

/** The workspace a session runs in; its machine's home until the machine lists it. */
export const workspaceOf = (host: Host, session: string) => host.sessions().find((info) => info.id === session)?.workspace ?? host.home;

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

const all = signal<Record<string, WorkspacePanels>>({});

/** A workspace's panels (reactive). */
export const panelsIn = (host: Host, workspace: string): WorkspacePanels => all()[workspaceKey(host, workspace)] ?? { layout: initialLayout(), panels: {} };
/** The panels of a session's workspace (reactive). */
export const panelsOf = (host: Host, session: string) => panelsIn(host, workspaceOf(host, session));

/** Replaces a workspace's panels: the dock's every layout change, restoring, closing. */
export function setPanelsIn(host: Host, workspace: string, next: WorkspacePanels) {
  all.update((current) => ({ ...current, [workspaceKey(host, workspace)]: next }));
}

/** The panels' keys in a part of the layout, in order. */
export const keysIn = (node: DockNode | null | undefined): string[] => (!node ? [] : node.type === "tabs" ? node.panels : node.children.flatMap(keysIn));

/** Every key in the layout: its center's and its docks'. */
export const keysOfLayout = (layout: DockAreaLayout) => [...keysIn(layout.center), ...keysIn(layout.left?.layout), ...keysIn(layout.right?.layout), ...keysIn(layout.bottom?.layout)];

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

/** `node` with each group's keys mapped by `edit` (a key replaced, or gone with `[]`), the shown tab kept where it can be. */
function mapKeys(node: DockNode, edit: (key: string) => string[]): DockNode {
  if (node.type === "split") return { ...node, children: node.children.map((child) => mapKeys(child, edit)) };
  const panels = node.panels.flatMap(edit);
  const active = node.panels[node.activeIndex ?? 0];
  const kept = active === undefined ? -1 : panels.indexOf(edit(active)[0] ?? "");
  return { ...node, panels, activeIndex: kept >= 0 ? kept : Math.max(0, Math.min(node.activeIndex ?? 0, panels.length - 1)) };
}

/** `layout` with `edit` applied to every group's keys, its center's and its docks'. A dock left without panels closes. */
function mapLayout(layout: DockAreaLayout, edit: (key: string) => string[]): DockAreaLayout {
  const next: DockAreaLayout = { ...layout, center: mapKeys(layout.center, edit) };
  for (const placement of ["left", "right", "bottom"] as const) {
    const dock = layout[placement];
    if (!dock) continue;
    const tree = mapKeys(dock.layout, edit);
    next[placement] = { ...dock, layout: tree, open: keysIn(tree).length > 0 && dock.open !== false };
  }
  return next;
}

/**
 * `layout` showing `key`: where it is (its group showing it, its dock open), else added to the dock for `side`, made
 * if there is none, and open. A pure edit of the layout, so a workspace not on screen opens there too. It keeps the
 * nodes' ids, which `dock.tsx` makes sure the layout has (see there).
 */
export function showIn(layout: DockAreaLayout, key: string, side: Placement): DockAreaLayout {
  const center = reveal(layout.center, key);
  if (center) return { ...layout, center };
  if (side === "center") return { ...layout, center: append(layout.center, key) };
  for (const placement of ["left", "right", "bottom"] as const) {
    const dock = layout[placement];
    const shown = dock && reveal(dock.layout, key);
    if (dock && shown) return { ...layout, [placement]: { ...dock, layout: shown, open: true } };
  }
  const dock = layout[side];
  return { ...layout, [side]: dock ? { ...dock, layout: append(dock.layout, key), open: true } : { layout: { type: "tabs", panels: [key] }, size: dockSize(side) } };
}

/** `layout` without `keys`: a closed tab, a session's panels gone with it. A dock left empty closes. */
export function without(layout: DockAreaLayout, keys: string[]): DockAreaLayout {
  return mapLayout(layout, (key) => (keys.includes(key) ? [] : [key]));
}

/** `layout` with `to` in `from`'s place and shown (a launcher's choice); `to` open elsewhere already stays there, shown, and `from` goes. */
export function replaceIn(layout: DockAreaLayout, from: string, to: string, side: Placement): DockAreaLayout {
  if (keysOfLayout(layout).includes(to)) return showIn(without(layout, [from]), to, side);
  return showIn(mapLayout(layout, (key) => [key === from ? to : key]), to, side);
}

/** A request to show a panel, which the workspace's dock takes up: on a phone or in a narrow pane it presents the panel's drawer or sheet. */
export type PanelRequest = { host: Host; workspace: string; key: string; seq: number };
let seq = 0;
/** The latest request; `dock.tsx` shows the panel, and compactly presents the drawer or sheet that holds it. */
export const requested = signal<PanelRequest>();

/** Opens `panel` in a workspace (in the dock at `side` when it is not open yet), or shows it where it is already open (a file again at another line). */
export function openPanelIn(host: Host, workspace: string, panel: Panel, side: Placement = sideOf(panel)) {
  const key = keyOf(panel);
  const current = panelsIn(host, workspace);
  setPanelsIn(host, workspace, { ...current, layout: showIn(current.layout, key, side), panels: { ...current.panels, [key]: panel } });
  requested.set({ host, workspace, key, seq: ++seq });
}

/** Opens `panel` beside a session's conversation, in its workspace (a link, a tool row, a subagent's chip). */
export const openPanel = (host: Host, session: string, panel: Panel) => openPanelIn(host, workspaceOf(host, session), panel);

/** `node` with `key` added to the tab group holding `beside`, after its tabs, and shown; as it was without that group. */
function appendBeside(node: DockNode, beside: string, key: string): DockNode {
  if (node.type === "tabs") return node.panels.includes(beside) ? { ...node, panels: [...node.panels, key], activeIndex: node.panels.length } : node;
  return { ...node, children: node.children.map((child) => appendBeside(child, beside, key)) };
}

/** Opens `panel` as a new tab of the group holding the panel at `beside` (its bar's New tab). */
export function openBeside(host: Host, workspace: string, beside: string, panel: Panel) {
  const key = keyOf(panel);
  const { layout, panels, session } = panelsIn(host, workspace);
  const add = (region: DockNode) => appendBeside(region, beside, key);
  const next: DockAreaLayout = { ...layout, center: add(layout.center) };
  for (const placement of ["left", "right", "bottom"] as const) {
    const dock = layout[placement];
    if (dock) next[placement] = { ...dock, layout: add(dock.layout) };
  }
  setPanelsIn(host, workspace, { layout: next, panels: { ...panels, [key]: panel }, session });
  requested.set({ host, workspace, key, seq: ++seq });
}

/** Puts `panel` in the place of the panel at `key` (a launcher's choice), or shows it where it is open already. */
export function replacePanel(host: Host, workspace: string, key: string, panel: Panel) {
  const next = keyOf(panel);
  const current = panelsIn(host, workspace);
  const { [key]: _, ...panels } = current.panels;
  setPanelsIn(host, workspace, { ...current, layout: replaceIn(current.layout, key, next, sideOf(panel)), panels: { ...panels, [next]: panel } });
  requested.set({ host, workspace, key: next, seq: ++seq });
}

/**
 * `next` with a launcher in its center when nothing else is left there (the conversation in a dock, the center's
 * other tabs closed): the center never empties, as nsh 0.8.1 leaves a panel moved out of its last group deaf to
 * presses (`dock.tsx`).
 */
function keepCenter(next: WorkspacePanels): WorkspacePanels {
  if (keysIn(next.layout.center).length) return next;
  const launcher: Panel = { kind: "launcher", id: newPanelId() };
  return { ...next, layout: showIn(next.layout, keyOf(launcher), "center"), panels: { ...next.panels, [keyOf(launcher)]: launcher } };
}

/** Closes the panel at `key`, whatever its group holds beside it: a dock's last tab hides the dock; the center's offers the launcher. The conversation stays. */
export function closePanelIn(host: Host, workspace: string, key: string) {
  if (key === conversationKey) return;
  const current = panelsIn(host, workspace);
  const { [key]: _, ...panels } = current.panels;
  setPanelsIn(host, workspace, keepCenter({ ...current, layout: without(current.layout, [key]), panels }));
}

/**
 * The workspace's panels as `session` shows them (undefined: the draft): with another session than they were last
 * shown with, that session's own panels close and the conversation shows, its dock open if it sits in one.
 */
export function showSession(host: Host, workspace: string, session: string | undefined) {
  const current = panelsIn(host, workspace);
  if (current.session === session && all()[workspaceKey(host, workspace)]) return;
  const gone = Object.entries(current.panels).flatMap(([key, panel]) => (sessionBound(panel) ? [key] : []));
  const panels = Object.fromEntries(Object.entries(current.panels).filter(([key]) => !gone.includes(key)));
  const layout = showIn(without(current.layout, gone), conversationKey, "right");
  setPanelsIn(host, workspace, keepCenter({ layout, panels, session }));
}

/** A fresh id for a browser, terminal or launcher panel. */
export const newPanelId = () => Math.random().toString(36).slice(2, 10);

/**
 * Titles panels give themselves while they show (a page's title, a shell's), over the one `dock.tsx` derives from the
 * panel (the file's name, the page's host), by workspace and key.
 */
const titles = signal<Record<string, string>>({});
export const panelTitle = (host: Host, workspace: string, key: string): string | undefined => titles()[`${workspaceKey(host, workspace)}\n${key}`];
export function setPanelTitle(host: Host, workspace: string, key: string, title: string | undefined) {
  const at = `${workspaceKey(host, workspace)}\n${key}`;
  titles.update(({ [at]: _, ...rest }) => (title ? { ...rest, [at]: title } : rest));
}

/** The dock on screen, a session's or the draft's: its workspace, whether each dock shows now, toggling it, and moving a panel (`dock.tsx`). */
export type DockControls = { host: Host; workspace: string; shown: (side: Side) => boolean; toggle: (side: Side) => void; move: (key: string, to: Placement) => void };
export const dockControls = signal<DockControls>();

/** Whether the dock on screen shows its dock at `side` (the title bar's toggles). */
export const dockShown = (side: Side) => dockControls()?.shown(side) ?? false;

/** Shows or hides the dock at `side` on screen (Mod+Alt+B, Mod+J); an empty one opens with the launcher, what to open in it. */
export function toggleDock(side: Side) {
  const dock = dockControls();
  if (!dock) return;
  if (keysIn(panelsIn(dock.host, dock.workspace).layout[side]?.layout).length) return dock.toggle(side);
  openPanelIn(dock.host, dock.workspace, { kind: "launcher", id: newPanelId() }, side);
}

/** Where the conversation is on screen: in the center, or in a dock (the user's drag, `moveConversation`). */
export function conversationPlace(): Placement | undefined {
  const dock = dockControls();
  if (!dock) return undefined;
  const layout = panelsIn(dock.host, dock.workspace).layout;
  return (["right", "bottom"] as const).find((side) => keysIn(layout[side]?.layout).includes(conversationKey)) ?? "center";
}

/** Moves the conversation into the side panel, or back to the center (the palette's; a drag does it beside another tab). */
export function moveConversation(to: Placement) {
  dockControls()?.move(conversationKey, to);
}

/** Opens a panel in the dock on screen (the palette's Show changes, New terminal, Open browser). */
export function openInShown(panel: Panel) {
  const dock = dockControls();
  if (dock) openPanelIn(dock.host, dock.workspace, panel);
}
