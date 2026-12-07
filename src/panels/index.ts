// A workspace's panels and their arrangement (a `DockAreaLayout`, edited with `layout.ts`), kept in memory per
// workspace rather than per session: another session of the same workspace finds its terminals, pages and files as
// they were. A session's own panels (a subagent's work, a turn's changes) close when another session shows.
// This module is the contract; `dock.tsx` draws the dock.
import { type Signal, signal, untracked } from "nsh";
import type { DockAreaLayout } from "nsh/base";
import type { Host } from "../host";
import { newPanelId, type Where } from "./kind";
import { closed, keyOf, type Panel, sessionBound, sideOf } from "./kinds";
import { append, appendBeside, dockSideOf, groupOf, groupsIn, keysIn, keysOf, type Placement, regionIn, regionOf, replace, reveal, show, type Side, splitBeside, type SplitSide, without } from "./layout";
import { holdCenter } from "./workarounds";

export type { Panel } from "./kinds";
export { keyOf, sessionBound, sideOf } from "./kinds";
export { newPanelId } from "./kind";
export type { PanelProps, Where } from "./kind";
export { keysIn, type Placement, type Side, type SplitSide } from "./layout";

/** The conversation's key in the layout; it is never closed. */
export const conversationKey = "conversation";

type WorkspacePanels = { layout: DockAreaLayout; panels: Record<string, Panel>; session?: string };

const initialLayout = (): DockAreaLayout => ({ center: { type: "tabs", panels: [conversationKey] } });

/** A new dock's size across its edge. */
const dockSize = (side: Side) => (side === "right" ? 440 : 260);

/** Each host object's number, so a machine and its mirror in one process keep their panels apart. */
const hostIds = new WeakMap<Host, number>();
let hosts = 0;
function hostId(host: Host) {
  const known = hostIds.get(host);
  if (known) return known;
  hostIds.set(host, ++hosts);
  return hosts;
}
const workspaceKey = (host: Host, workspace: string) => `${hostId(host)}\n${workspace}`;

/** Each workspace's panels in a signal of its own, so one workspace's edits do not notify the others' readers. */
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

export const workspaceOf = (host: Host, session: string) => host.sessions().find((info) => info.id === session)?.workspace ?? host.home;

export const panelsIn = (host: Host, workspace: string): WorkspacePanels => slotOf(host, workspace)() ?? unopened;

/** Every edit of a workspace's panels: keeps the center from emptying (`workarounds.ts`) and tells panels that left for good. */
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

export const setPanelsIn = (host: Host, workspace: string, next: WorkspacePanels) => update(host, workspace, () => next);

type PanelRequest = { host: Host; workspace: string; key: string; seq: number; focus?: boolean };
let seq = 0;
/** The latest request to show a panel (and with `focus`, to give it the keyboard focus); `dock.tsx` shows it,
 * presenting the drawer or sheet when compact and the page on a phone. */
export const requested = signal<PanelRequest>();
const request = (host: Host, workspace: string, key: string, focus?: boolean) => requested.set({ host, workspace, key, seq: ++seq, focus });

/** Opens `panel` in the dock at `side`, or shows it where it is already open; with `focus`, it takes the keyboard focus. */
export function openPanelIn(host: Host, workspace: string, panel: Panel, side: Placement = sideOf(panel), focus?: boolean) {
  const key = keyOf(panel);
  update(host, workspace, (current) => ({ ...current, layout: show(current.layout, key, side, dockSize), panels: { ...current.panels, [key]: panel } }));
  request(host, workspace, key, focus);
}

/** Opens `panel` in the session's workspace. */
export const openPanel = (host: Host, session: string, panel: Panel) => openPanelIn(host, workspaceOf(host, session), panel);

/** Opens `panel` as a new tab of the group holding `beside`. */
export function openBeside(host: Host, workspace: string, beside: string, panel: Panel) {
  const key = keyOf(panel);
  update(host, workspace, (current) => ({ ...current, layout: appendBeside(current.layout, beside, key), panels: { ...current.panels, [key]: panel } }));
  request(host, workspace, key);
}

/** Puts `panel` in the place of the panel at `key`, or shows it where it is open already. */
function replacePanel(host: Host, workspace: string, key: string, panel: Panel) {
  const next = keyOf(panel);
  update(host, workspace, (current) => {
    const { [key]: _, ...panels } = current.panels;
    return { ...current, layout: replace(current.layout, key, next), panels: { ...panels, [next]: panel } };
  });
  request(host, workspace, next);
}

/** Closes the panel at `key`; the conversation stays. */
export function closePanelIn(host: Host, workspace: string, key: string) {
  const current = panelsIn(host, workspace);
  if (key === conversationKey || !(key in current.panels || keysOf(current.layout).includes(key))) return;
  update(host, workspace, (current) => {
    const { [key]: _, ...panels } = current.panels;
    return { ...current, layout: without(current.layout, [key]), panels };
  });
}

/** Moves the panel at `key` to `to` as a drag does: after the group's tabs there, or in place of a launcher alone there. */
function movePanelIn(host: Host, workspace: string, key: string, to: Placement) {
  update(host, workspace, (current) => {
    const layout = without(current.layout, [key]);
    const there = keysIn(regionIn(layout, to));
    const holder = there.length === 1 && current.panels[there[0]]?.kind === "launcher" ? there[0] : undefined;
    if (!holder) return { ...current, layout: append(layout, key, to, dockSize) };
    const { [holder]: _, ...panels } = current.panels;
    return { ...current, layout: replace(layout, holder, key), panels };
  });
}

/** Shows the workspace's panels for `session` (none: the draft): another session than last closes session-bound panels and reveals the conversation. */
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

/** Titles panels give themselves while shown (a page's, a shell's folder), with a tooltip's detail, by workspace and
 * key; they override the kind's own. */
type Title = { title: string; detail?: string };
const titles = signal<Record<string, Title>>({});
const givenTitle = (host: Host, workspace: string, key: string): Title | undefined => titles()[`${workspaceKey(host, workspace)}\n${key}`];
export const panelTitle = (host: Host, workspace: string, key: string) => givenTitle(host, workspace, key)?.title;
export const panelDetail = (host: Host, workspace: string, key: string) => givenTitle(host, workspace, key)?.detail;
function setPanelTitle(host: Host, workspace: string, key: string, title?: string, detail?: string) {
  const at = `${workspaceKey(host, workspace)}\n${key}`;
  const was = untracked(titles)[at];
  if (was?.title === title && was?.detail === detail) return;
  titles.update(({ [at]: _, ...rest }) => (title ? { ...rest, [at]: { title, detail } } : rest));
}

/** How each panel shown takes the keyboard focus (`PanelProps.focusable`), by workspace and key, and the one asked to
 * before its content showed, which takes it as it registers. */
const focusers = new Map<string, () => void>();
let pendingFocus: string | undefined;
/** The panel with the keyboard focus inside it (`dock.tsx` follows it), by workspace and key. */
let focusedAt: string | undefined;

/** Gives the panel at `key` the keyboard focus, now or as soon as its content shows. */
export function focusPanel(host: Host, workspace: string, key: string) {
  const at = `${workspaceKey(host, workspace)}\n${key}`;
  const focus = focusers.get(at);
  pendingFocus = focus ? undefined : at;
  focus?.();
}

/** The dock says the keyboard focus came into (`true`) or left the panel at `key`. */
export function panelFocused(host: Host, workspace: string, key: string, now: boolean) {
  const at = `${workspaceKey(host, workspace)}\n${key}`;
  if (now) focusedAt = at;
  else if (focusedAt === at) focusedAt = undefined;
}
const hasFocus = (host: Host, workspace: string, key: string) => focusedAt === `${workspaceKey(host, workspace)}\n${key}`;

export const panelActions = (host: Host, workspace: string, key: string) => ({
  open: (panel: Panel) => openPanelIn(host, workspace, panel),
  replace: (panel: Panel) => replacePanel(host, workspace, key, panel),
  retitle: (title?: string, detail?: string) => setPanelTitle(host, workspace, key, title, detail),
  close: () => closePanelIn(host, workspace, key),
  focusable: (focus: () => void) => {
    const at = `${workspaceKey(host, workspace)}\n${key}`;
    focusers.set(at, focus);
    if (pendingFocus === at) {
      pendingFocus = undefined;
      focus();
    }
    return () => {
      if (focusers.get(at) === focus) focusers.delete(at);
    };
  },
});

/** The dock on screen (set by `dock.tsx`): whether the dock at a side shows and holds panels, and showing or hiding it. A phone's one page of panels is every side. */
export type DockControls = { host: Host; workspace: string; shown: (side: Side) => boolean; holds: (side: Side) => boolean; toggle: (side: Side) => void };
export const dockControls = signal<DockControls>();

/** Shows or hides the dock at `side`; an empty one opens with the launcher. */
export function toggleIn(dock: DockControls, side: Side) {
  if (dock.holds(side)) return dock.toggle(side);
  openPanelIn(dock.host, dock.workspace, { kind: "launcher", id: newPanelId() }, side);
}

/** Shows or hides the dock at `side` on screen (Mod+Alt+B, Mod+J). */
export function toggleDock(side: Side) {
  const dock = dockControls();
  if (dock) toggleIn(dock, side);
}

/**
 * Mod+`, as VS Code's: a terminal in the bottom dock, focused. The one there already shows (the shown tab, else the
 * first), else a new one joins the bottom dock's tabs (making the dock when it has none). With a terminal there
 * focused already, the bottom dock hides instead.
 */
function toggleTerminalIn(dock: DockControls) {
  const { layout, panels } = untracked(() => panelsIn(dock.host, dock.workspace));
  const bottom = regionIn(layout, "bottom");
  const terminals = keysIn(bottom).filter((key) => panels[key]?.kind === "terminal");
  if (untracked(() => dock.shown("bottom")) && terminals.some((key) => hasFocus(dock.host, dock.workspace, key))) return dock.toggle("bottom");
  const front = bottom && groupsIn(bottom).flatMap((group) => group.panels[group.activeIndex ?? 0] ?? []);
  const key = terminals.find((each) => front?.includes(each)) ?? terminals[0];
  const panel: Panel = (key && panels[key]) || { kind: "terminal", id: newPanelId() };
  openPanelIn(dock.host, dock.workspace, panel, "bottom", true);
}

export function toggleTerminal() {
  const dock = dockControls();
  if (dock) toggleTerminalIn(dock);
}

export function conversationPlace(): Placement | undefined {
  const dock = dockControls();
  if (!dock) return undefined;
  return dockSideOf(regionOf(panelsIn(dock.host, dock.workspace).layout, conversationKey)) ?? "center";
}

export function moveConversation(to: Placement) {
  const dock = dockControls();
  if (dock) movePanelIn(dock.host, dock.workspace, conversationKey, to);
}

/** The panel a split acts on (VS Code's active editor): the one with the keyboard focus in the dock on screen, else the
 * conversation. */
function activeIn(dock: DockControls) {
  const prefix = `${workspaceKey(dock.host, dock.workspace)}\n`;
  return focusedAt?.startsWith(prefix) ? focusedAt.slice(prefix.length) : conversationKey;
}

/** Splits the active panel's group (Mod+\ to the right): a new group on `side` with the launcher, to choose what goes
 * there. */
export function splitShown(side: SplitSide) {
  const dock = dockControls();
  if (!dock) return;
  const beside = activeIn(dock);
  const launcher: Panel = { kind: "launcher", id: newPanelId() };
  const key = keyOf(launcher);
  update(dock.host, dock.workspace, (current) => ({ ...current, layout: splitBeside(current.layout, beside, key, side), panels: { ...current.panels, [key]: launcher } }));
  request(dock.host, dock.workspace, key, true);
}

/** Whether the active panel shares its group, so it can move into a split of its own beside the rest. */
export function activeShares() {
  const dock = dockControls();
  return !!dock && (groupOf(panelsIn(dock.host, dock.workspace).layout, activeIn(dock))?.panels.length ?? 0) > 1;
}

/** Moves the active panel out of its group into a new one on `side` of it, as a tab dragged to that edge does. */
export function moveToSplit(side: SplitSide) {
  const dock = dockControls();
  if (!dock || !activeShares()) return;
  const key = activeIn(dock);
  update(dock.host, dock.workspace, (current) => {
    const group = groupOf(current.layout, key);
    const beside = group?.panels.find((each) => each !== key);
    return beside ? { ...current, layout: splitBeside(without(current.layout, [key]), beside, key, side) } : current;
  });
  request(dock.host, dock.workspace, key, true);
}

export function openInShown(panel: Panel) {
  const dock = dockControls();
  if (dock) openPanelIn(dock.host, dock.workspace, panel);
}
