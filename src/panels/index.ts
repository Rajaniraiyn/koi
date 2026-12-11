// A conversation's panels and their arrangement, kept in memory per conversation (a session's, or a new session's by its
// workspace) and between launches, as its draft's text is: a split, a terminal, a page made in one are there when
// the user comes back to it, and a conversation with nothing set up shows the default (`slot.ts` is the model).
// The arrangement is one tree of tab groups with the conversation's tab in it (`layout.ts`): a panel opens beside the
// conversation, in the group next to it or a split of its own. This module is the contract; `dock.tsx` draws the tree.
import { type Accessor, signal, type Signal, untracked } from "nsh";
import type { Host } from "../host";
import { persistedRecord } from "../lib/persisted";
import { newPanelId, type Where } from "./kind";
import { closed, type Panel } from "./kinds";
import type { PhonePanels } from "./phone";
import { appendBeside, frontIn, groupOf, keysOf, place, rename, replace, splitBeside, type SplitSide, without } from "./layout";
import { conversationKey, emptySlot, isEmpty, keyIn, kept, type Slot, settled, slotId, slotSchema } from "./slot";

export type { Panel } from "./kinds";
export { keyOf } from "./kinds";
export { newPanelId } from "./kind";
export type { PanelProps, Where } from "./kind";
export { keysIn, type SplitSide } from "./layout";
export { conversationKey, keyIn, type Slot, slotId } from "./slot";

/**
 * Every conversation's slot. What was set up this run is in `live`, a signal per slot so one conversation's edits do
 * not wake the others' readers; `stored` is what Storage kept (read once it loads, written a beat after an edit) and
 * shows until a slot is edited. A slot with nothing but its conversation is not kept at all.
 */
let record: ReturnType<typeof persistedRecord<Slot>> | undefined;
// Made when first used: the kind modules this one reaches import it back, so `slotSchema` may still be loading.
const stored = () => (record ??= persistedRecord("panels", slotSchema, 400));
const live = new Map<string, Signal<Slot | undefined>>();
const liveOf = (id: string) => {
  const known = live.get(id);
  if (known) return known;
  const made = signal<Slot>();
  live.set(id, made);
  return made;
};
const read = (id: string) => liveOf(id)() ?? stored().get(id);
/** `slot` is the conversation's from now, and kept for the next launch when it is a session's: a new session's draft
 * does not outlast the app (its id is made anew each launch), so its panels are not kept. */
function write(id: string, slot?: Slot, keep = true) {
  liveOf(id).set(slot ?? emptySlot());
  stored().set(id, keep && slot ? kept(slot) : undefined);
}

let blank: Slot | undefined;
const unopened = () => (blank ??= emptySlot());

export const workspaceOf = (host: Host, session: string) => host.sessions().find((info) => info.id === session)?.workspace ?? host.home;

export const panelsIn = (where: Where): Slot => read(slotId(where)) ?? unopened();

/** Every edit of a conversation's panels: keeps the invariants (`settled`) and tells panels that left for good. */
function update(where: Where, edit: (current: Slot) => Slot) {
  const id = slotId(where);
  const current = untracked(() => read(id)) ?? unopened();
  const next = settled(edit(current));
  write(id, next, where.session !== undefined);
  for (const [key, panel] of Object.entries(current.panels)) {
    if (next.panels[key]) continue;
    closed(panel, where);
    setPanelTitle(key, undefined);
  }
}

export const setPanelsIn = (where: Where, next: Slot) => update(where, () => next);

/** The conversation `session` has is gone (deleted): its panels end with it, and its slot with them. */
export function forgetSession(host: Host, session: string, workspace: string) {
  const where = { host, workspace, session };
  update(where, () => emptySlot());
  write(slotId(where), undefined);
}

/** The first prompt of a new session (`draft`) made it: the session takes the panels its draft had, as they were. */
export function carryDraft(host: Host, workspace: string, draft: string, session: string) {
  const [from, to] = [{ host, workspace, draft }, { host, workspace, session }];
  const had = untracked(() => read(slotId(from)));
  if (!had || isEmpty(had)) return;
  const key = (old: string) => (old === conversationKey || !had.panels[old] ? old : keyIn(to, had.panels[old]));
  const next = { layout: rename(had.layout, key), panels: Object.fromEntries(Object.entries(had.panels).map(([old, panel]) => [key(old), panel])) };
  write(slotId(to), next);
  write(slotId(from), undefined, false);
}

/** A new session's draft was thrown away: its panels end with it. */
export function forgetDraft(host: Host, workspace: string, draft: string) {
  const where = { host, workspace, draft };
  update(where, () => emptySlot());
  write(slotId(where), undefined, false);
}

type PanelRequest = Where & { key: string; seq: number; focus?: boolean };
let seq = 0;
/** The latest request to show a panel (and with `focus`, to give it the keyboard focus); `dock.tsx` shows it: its tab
 * in its group, and the page on a phone. */
export const requested = signal<PanelRequest>();
const request = (where: Where, key: string, focus?: boolean) => requested.set({ ...where, key, seq: ++seq, focus });

/** Opens `panel` beside the conversation (`place`), or shows it where it is already open; with `focus`, it takes the
 * keyboard focus. */
export function openPanelIn(where: Where, panel: Panel, focus?: boolean) {
  const key = keyIn(where, panel);
  update(where, (current) => ({ layout: place(current.layout, key, conversationKey), panels: { ...current.panels, [key]: panel } }));
  request(where, key, focus);
}

/** Puts `panel` beside the conversation without asking to show it, and gives its key: the stacked page has it ready under
 * a swipe that is bringing the page up. */
export function addPanelIn(where: Where, panel: Panel) {
  const key = keyIn(where, panel);
  update(where, (current) => ({ layout: place(current.layout, key, conversationKey), panels: { ...current.panels, [key]: panel } }));
  return key;
}

/** Opens `panel` in the session's conversation. */
export const openPanel = (host: Host, session: string, panel: Panel) => openPanelIn({ host, workspace: workspaceOf(host, session), session }, panel);

/** Opens `panel` as a new tab of the group holding `beside`. */
export function openBeside(where: Where, beside: string, panel: Panel) {
  const key = keyIn(where, panel);
  update(where, (current) => ({ layout: appendBeside(current.layout, beside, key), panels: { ...current.panels, [key]: panel } }));
  request(where, key);
}

/** Puts `panel` in the place of the panel at `key`, or shows it where it is open already. */
function replacePanel(where: Where, key: string, panel: Panel) {
  const next = keyIn(where, panel);
  update(where, (current) => {
    const { [key]: _, ...panels } = current.panels;
    return { layout: replace(current.layout, key, next), panels: { ...panels, [next]: panel } };
  });
  request(where, next);
}

/** Closes the panel at `key`; the conversation stays. */
export function closePanelIn(where: Where, key: string) {
  const current = panelsIn(where);
  if (key === conversationKey || !(key in current.panels || keysOf(current.layout).includes(key))) return;
  update(where, (current) => {
    const { [key]: _, ...panels } = current.panels;
    return { layout: without(current.layout, [key]), panels };
  });
}

/** Titles panels give themselves while shown (a page's, a shell's folder), with a tooltip's detail, by key (a key is of
 * one conversation's panel); they override the kind's own. */
type Title = { title: string; detail?: string };
/** A signal per key, as `live` is: one tab retitled wakes only its own title. */
const titles = new Map<string, Signal<Title | undefined>>();
const titleAt = (key: string) => {
  const known = titles.get(key);
  if (known) return known;
  const made = signal<Title | undefined>(undefined, { equals: (a, b) => a?.title === b?.title && a?.detail === b?.detail });
  titles.set(key, made);
  return made;
};
export const panelTitle = (key: string) => titleAt(key)()?.title;
export const panelDetail = (key: string) => titleAt(key)()?.detail;
function setPanelTitle(key: string, title?: string, detail?: string) {
  titleAt(key).set(title ? { title, detail } : undefined);
}

/** How each panel shown takes the keyboard focus (`PanelProps.focusable`), by key, and the one asked to before its
 * content showed, which takes it as it registers. */
const focusers = new Map<string, () => void>();
let pendingFocus: string | undefined;
/** The panel with the keyboard focus inside it (`dock.tsx` follows it). */
let focusedAt: string | undefined;

/** Gives the panel at `key` the keyboard focus, now or as soon as its content shows. */
export function focusPanel(key: string) {
  const focus = focusers.get(key);
  pendingFocus = focus ? undefined : key;
  focus?.();
}

/** The dock says the keyboard focus came into (`true`) or left the panel at `key`. */
export function panelFocused(key: string, now: boolean) {
  if (now) focusedAt = key;
  else if (focusedAt === key) focusedAt = undefined;
}

/** What a panel's content may do, from where its conversation is (read when it acts: a new session's panels become the session's). */
export const panelActions = (where: Accessor<Where>, key: string) => ({
  open: (panel: Panel) => openPanelIn(where(), panel),
  replace: (panel: Panel) => replacePanel(where(), key, panel),
  retitle: (title?: string, detail?: string) => setPanelTitle(key, title, detail),
  close: () => closePanelIn(where(), key),
  focusable: (focus: () => void) => {
    focusers.set(key, focus);
    if (pendingFocus === key) {
      pendingFocus = undefined;
      focus();
    }
    return () => {
      if (focusers.get(key) === focus) focusers.delete(key);
    };
  },
});

/** The panels' page over the conversation in a stacked window (`phone.tsx`, a route of the app's stack): whether it is up
 * and holds panels, bringing it up (one holding panels) or taking it away, and what it shows (`phone`). */
export type PanelPage = { shown: () => boolean; holds: () => boolean; show: () => void; hide: () => void; phone: PhonePanels };
/** The dock on screen (set by `dock.tsx`): the conversation it is of, and in a stacked window its page of panels. */
export type DockControls = { where: Accessor<Where>; page?: PanelPage };
export const dockControls = signal<DockControls>();

/** Brings the stacked window's page of panels up, or takes it away; with no panel to show it opens with the launcher,
 * so the page never comes up blank (Mod+Alt+B, the header's Panels). Side by side the panels are in the tree, beside
 * the conversation: nothing to toggle. */
export function togglePanels() {
  const dock = dockControls();
  const page = dock?.page;
  if (!dock || !page) return;
  if (untracked(page.shown)) return page.hide();
  if (untracked(page.holds)) return page.show();
  openPanelIn(untracked(dock.where), { kind: "launcher", id: newPanelId() });
}

/**
 * Mod+`: a terminal, focused. The one shown in its group comes first, else the first open, else a new one opens beside
 * the conversation as any panel does.
 */
export function showTerminal() {
  const dock = dockControls();
  if (!dock) return;
  const where = untracked(dock.where);
  const { layout, panels } = untracked(() => panelsIn(where));
  const terminals = keysOf(layout).filter((key) => panels[key]?.kind === "terminal");
  const front = frontIn(layout.center);
  const key = terminals.find((each) => front.includes(each)) ?? terminals[0];
  openPanelIn(where, (key && panels[key]) || { kind: "terminal", id: newPanelId() }, true);
}

/** The panel a split acts on (VS Code's active editor): the one with the keyboard focus in the dock on screen, else the
 * conversation. */
function activeIn(dock: DockControls) {
  const { layout } = panelsIn(dock.where());
  return focusedAt && keysOf(layout).includes(focusedAt) ? focusedAt : conversationKey;
}

/** Splits the active panel's group (Mod+\ to the right): a new group on `side` with `panel`, by default the launcher,
 * to choose what goes there. */
export function splitShown(side: SplitSide, panel: Panel = { kind: "launcher", id: newPanelId() }) {
  const dock = dockControls();
  if (!dock) return;
  const where = untracked(dock.where);
  const beside = untracked(() => activeIn(dock));
  const key = keyIn(where, panel);
  if (untracked(() => keysOf(panelsIn(where).layout)).includes(key)) return openPanelIn(where, panel, true);
  update(where, (current) => ({ layout: splitBeside(current.layout, beside, key, side), panels: { ...current.panels, [key]: panel } }));
  request(where, key, true);
}

/** Whether the active panel shares its group, so it can move into a split of its own beside the rest. */
export function activeShares() {
  const dock = dockControls();
  return !!dock && (groupOf(panelsIn(dock.where()).layout, activeIn(dock))?.panels.length ?? 0) > 1;
}

/** Moves the active panel out of its group into a new one on `side` of it, as a tab dragged to that edge does. */
export function moveToSplit(side: SplitSide) {
  const dock = dockControls();
  if (!dock || !untracked(activeShares)) return;
  const where = untracked(dock.where);
  const key = untracked(() => activeIn(dock));
  update(where, (current) => {
    const group = groupOf(current.layout, key);
    const beside = group?.panels.find((each) => each !== key);
    return beside ? { ...current, layout: splitBeside(without(current.layout, [key]), beside, key, side) } : current;
  });
  request(where, key, true);
}

export function openInShown(panel: Panel) {
  const dock = dockControls();
  if (dock) openPanelIn(untracked(dock.where), panel);
}

/** The panels of the conversation on screen. */
export function shownPanels(): Record<string, Panel> {
  const dock = dockControls();
  return dock ? panelsIn(dock.where()).panels : {};
}
