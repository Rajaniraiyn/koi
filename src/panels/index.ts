// A workspace's panels, as T3 Code's right panel and VS Code's docks: what the
// agent's work points at, opened beside the conversation instead of in another
// app. Each kind of panel is a module (`kinds.tsx` registers them); the
// conversation is a panel too, the one session shown (or the new session's
// draft), wherever the user put it.
//
// The panels and their arrangement (a `DockAreaLayout`, edited with
// `layout.ts`) belong to the workspace, not to a session, in memory for as
// long as the app runs: another session of the same workspace finds its
// terminals, pages and files as they were, and one of another workspace
// brings that workspace's. T3 Code and opencode keep them per thread; a
// workspace's shells and dev servers outlive any one session, as VS Code's
// terminals outlive its chats. What is a session's own (a subagent's work, a
// turn's changes) closes when another session shows; the plan follows the
// session shown, as the conversation does. On phones the same layout shows as
// nsh's compact dock: the panels in a drawer and a sheet over the
// conversation. This module is the contract: each workspace's panels, the
// edits to them, and the dock on screen's commands, which `dock.tsx` draws.
import { type Signal, signal, untracked, windowSize } from "nsh";
import type { DockAreaLayout } from "nsh/base";
import type { Host } from "../host";
import { phone } from "../lib/platform";
import { newPanelId, type Where } from "./kind";
import { closed, keyOf, type Panel, sessionBound, sideOf } from "./kinds";
import { append, appendBeside, keysIn, keysOf, type Placement, regionIn, regionOf, replace, reveal, show, type Side, without } from "./layout";
import { holdCenter } from "./workarounds";

export type { Panel } from "./kinds";
export { keyOf, sessionBound, sideOf } from "./kinds";
export { newPanelId } from "./kind";
export type { PanelProps, Where } from "./kind";
export { keysIn, type Placement, type Side } from "./layout";

/** The conversation's key in the layout: the session shown, or the draft; never closed. */
export const conversationKey = "conversation";

/** One workspace's panels: their arrangement, what each key shows, and the session they were last shown with. */
export type WorkspacePanels = { layout: DockAreaLayout; panels: Record<string, Panel>; session?: string };

/** The conversation alone; the docks are made as panels open into them. */
const initialLayout = (): DockAreaLayout => ({ center: { type: "tabs", panels: [conversationKey] } });

/**
 * A new dock's size across its edge: T3 Code's right panel and VS Code's panel on the desktops; on a phone the drawer
 * leaves a strip of the conversation beside it (as Android's modal side sheet does) and the sheet most of the screen.
 */
export function dockSize(side: Side) {
  const window = windowSize();
  if (phone) return side === "right" ? Math.max(window.width - 48, 280) : Math.round(window.height * 0.6);
  return side === "right" ? 440 : 260;
}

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

/** Each workspace's panels, a signal of its own (none until it is first edited), so one workspace's edits leave the others' readers be. */
const workspaces = new Map<string, Signal<WorkspacePanels | undefined>>();
const slotOf = (host: Host, workspace: string) => {
  const key = workspaceKey(host, workspace);
  const known = workspaces.get(key);
  if (known) return known;
  const made = signal<WorkspacePanels>();
  workspaces.set(key, made);
  return made;
};
const unopened: WorkspacePanels = { layout: initialLayout(), panels: {} };

/** The workspace a session runs in; its machine's home until the machine lists it. */
export const workspaceOf = (host: Host, session: string) => host.sessions().find((info) => info.id === session)?.workspace ?? host.home;

/** A workspace's panels (reactive). */
export const panelsIn = (host: Host, workspace: string): WorkspacePanels => slotOf(host, workspace)() ?? unopened;

/**
 * Every edit of a workspace's panels: the center kept from emptying (`workarounds.ts`), and each panel that left for
 * good told so (its shell ends, its title goes).
 */
function update(host: Host, workspace: string, edit: (current: WorkspacePanels) => WorkspacePanels) {
  const slot = slotOf(host, workspace);
  const current = untracked(slot) ?? unopened;
  const next = holdCenter(edit(current), (): [string, Panel] => {
    const launcher: Panel = { kind: "launcher", id: newPanelId() };
    return [keyOf(launcher), launcher];
  });
  slot.set(next);
  const where: Where = { host, workspace, session: next.session };
  for (const [key, panel] of Object.entries(current.panels)) {
    if (next.panels[key]) continue;
    closed(panel, where);
    setPanelTitle(host, workspace, key, undefined);
  }
}

/** Replaces a workspace's panels: the dock's every layout change, restoring, closing. */
export const setPanelsIn = (host: Host, workspace: string, next: WorkspacePanels) => update(host, workspace, () => next);

/** A request to show a panel, which the workspace's dock takes up: on a phone or in a narrow pane it presents the panel's drawer or sheet. */
export type PanelRequest = { host: Host; workspace: string; key: string; seq: number };
let seq = 0;
/** The latest request; `dock.tsx` shows the panel, and compactly presents the drawer or sheet that holds it. */
export const requested = signal<PanelRequest>();
const request = (host: Host, workspace: string, key: string) => requested.set({ host, workspace, key, seq: ++seq });

/** Opens `panel` in a workspace (in the dock at `side` when it is not open yet), or shows it where it is already open (a file again at another line). */
export function openPanelIn(host: Host, workspace: string, panel: Panel, side: Placement = sideOf(panel)) {
  const key = keyOf(panel);
  update(host, workspace, (current) => ({ ...current, layout: show(current.layout, key, side, dockSize), panels: { ...current.panels, [key]: panel } }));
  request(host, workspace, key);
}

/** Opens `panel` beside a session's conversation, in its workspace (a link, a tool row, a subagent's chip). */
export const openPanel = (host: Host, session: string, panel: Panel) => openPanelIn(host, workspaceOf(host, session), panel);

/** Opens `panel` as a new tab of the group holding the panel at `beside` (its bar's New tab). */
export function openBeside(host: Host, workspace: string, beside: string, panel: Panel) {
  const key = keyOf(panel);
  update(host, workspace, (current) => ({ ...current, layout: appendBeside(current.layout, beside, key), panels: { ...current.panels, [key]: panel } }));
  request(host, workspace, key);
}

/** Puts `panel` in the place of the panel at `key` (a launcher's choice), or shows it where it is open already. */
export function replacePanel(host: Host, workspace: string, key: string, panel: Panel) {
  const next = keyOf(panel);
  update(host, workspace, (current) => {
    const { [key]: _, ...panels } = current.panels;
    return { ...current, layout: replace(current.layout, key, next), panels: { ...panels, [next]: panel } };
  });
  request(host, workspace, next);
}

/** Closes the panel at `key`, whatever its group holds beside it: a dock's last tab hides the dock; the center's offers the launcher. The conversation stays. */
export function closePanelIn(host: Host, workspace: string, key: string) {
  const current = panelsIn(host, workspace);
  if (key === conversationKey || !(key in current.panels || keysOf(current.layout).includes(key))) return;
  update(host, workspace, (current) => {
    const { [key]: _, ...panels } = current.panels;
    return { ...current, layout: without(current.layout, [key]), panels };
  });
}

/**
 * Moves the panel at `key` to `to`, as a drag does: after the tabs of the group there, shown, or in place of a
 * launcher alone there (an empty dock's, the center's), which it takes; a dock missing there is made.
 */
export function movePanelIn(host: Host, workspace: string, key: string, to: Placement) {
  update(host, workspace, (current) => {
    const layout = without(current.layout, [key]);
    const there = keysIn(regionIn(layout, to));
    const holder = there.length === 1 && current.panels[there[0]]?.kind === "launcher" ? there[0] : undefined;
    if (!holder) return { ...current, layout: append(layout, key, to, dockSize) };
    const { [holder]: _, ...panels } = current.panels;
    return { ...current, layout: replace(layout, holder, key), panels };
  });
}

/**
 * The workspace's panels as `session` shows them (undefined: the draft): with another session than they were last
 * shown with, that session's own panels close and the conversation shows, its dock open if it sits in one.
 */
export function showSession(host: Host, workspace: string, session?: string) {
  const known = untracked(slotOf(host, workspace));
  if (known && known.session === session) return;
  update(host, workspace, (current) => {
    const gone = Object.entries(current.panels).flatMap(([key, panel]) => (sessionBound(panel) ? [key] : []));
    const panels = Object.fromEntries(Object.entries(current.panels).filter(([key]) => !gone.includes(key)));
    const layout = without(current.layout, gone);
    return { layout: reveal(layout, conversationKey) ?? layout, panels, session };
  });
}

/**
 * Titles panels give themselves while they show (a page's title, a shell's), over the one their kind derives from
 * the panel (the file's name, the page's host), by workspace and key.
 */
const titles = signal<Record<string, string>>({});
export const panelTitle = (host: Host, workspace: string, key: string): string | undefined => titles()[`${workspaceKey(host, workspace)}\n${key}`];
export function setPanelTitle(host: Host, workspace: string, key: string, title?: string) {
  const at = `${workspaceKey(host, workspace)}\n${key}`;
  if (untracked(titles)[at] === title) return;
  titles.update(({ [at]: _, ...rest }) => (title ? { ...rest, [at]: title } : rest));
}

/** What a panel's content may do to its workspace's dock (`PanelProps`): open another panel, put one in its place, name its tab. */
export const panelActions = (host: Host, workspace: string, key: string) => ({
  open: (panel: Panel) => openPanelIn(host, workspace, panel),
  replace: (panel: Panel) => replacePanel(host, workspace, key, panel),
  retitle: (title?: string) => setPanelTitle(host, workspace, key, title),
});

/** The dock on screen, a session's or the draft's: its workspace, whether each dock shows now, and showing or hiding it (`dock.tsx`). */
export type DockControls = { host: Host; workspace: string; shown: (side: Side) => boolean; toggle: (side: Side) => void };
export const dockControls = signal<DockControls>();

/** Shows or hides the dock at `side` of `dock`; an empty one opens with the launcher, what to open in it. */
export function toggleIn(dock: DockControls, side: Side) {
  if (keysIn(regionIn(panelsIn(dock.host, dock.workspace).layout, side)).length) return dock.toggle(side);
  openPanelIn(dock.host, dock.workspace, { kind: "launcher", id: newPanelId() }, side);
}

/** Shows or hides the dock at `side` on screen (Mod+Alt+B, Mod+J). */
export function toggleDock(side: Side) {
  const dock = dockControls();
  if (dock) toggleIn(dock, side);
}

/** Where the conversation is on screen: in the center, or in a dock (the user's drag, `moveConversation`). */
export function conversationPlace(): Placement | undefined {
  const dock = dockControls();
  if (!dock) return undefined;
  const region = regionOf(panelsIn(dock.host, dock.workspace).layout, conversationKey);
  return region === "right" || region === "bottom" ? region : "center";
}

/** Moves the conversation into a dock, or back to the center (the palette's; a drag does it beside another tab). */
export function moveConversation(to: Placement) {
  const dock = dockControls();
  if (dock) movePanelIn(dock.host, dock.workspace, conversationKey, to);
}

/** Opens a panel in the dock on screen (the palette's Show changes, New terminal, Open browser). */
export function openInShown(panel: Panel) {
  const dock = dockControls();
  if (dock) openPanelIn(dock.host, dock.workspace, panel);
}
