// Pure edits of a conversation's panel tree: nsh's `DockAreaLayout`, of which Koi uses only the center. The center is
// one tree of tab groups in splits, the conversation's tab among them; Koi has no docks on the area's edges (a panel
// opened beside the conversation is a split of the center, `place`), so the tree is the whole arrangement at every width
// a window shows it side by side. Edits keep the ids of surviving nodes: the area knows a group by its id (see
// `upstream/dock-ids.ts`), so dropping them would make the groups again.
import type { DockAreaLayout, DockNode } from "nsh/base";

/** A tab group: the panels it holds, in tab order, one of them shown. */
type Group = Extract<DockNode, { type: "tabs" }>;

export const keysIn = (node?: DockNode | null): string[] => (!node ? [] : node.type === "tabs" ? node.panels : node.children.flatMap(keysIn));

/** Every key in the layout, in the tree's reading order. */
export const keysOf = (layout: DockAreaLayout) => keysIn(layout.center);

export const groupsIn = (node?: DockNode | null): Group[] => (!node ? [] : node.type === "tabs" ? [node] : node.children.flatMap(groupsIn));

export const groupOf = (layout: DockAreaLayout, key: string) => groupsIn(layout.center).find((group) => group.panels.includes(key));

/** The panels a tree shows: each group's shown tab. */
export const frontIn = (node?: DockNode | null): string[] => groupsIn(node).flatMap((group) => group.panels[group.activeIndex ?? 0] ?? []);

/** The tab groups along the top of a tree, from the left: what carries the title bar's row. */
export const topGroupsIn = (node?: DockNode | null): Group[] => {
  if (!node) return [];
  if (node.type === "tabs") return [node];
  return node.axis === "horizontal" ? node.children.flatMap(topGroupsIn) : topGroupsIn(node.children[0]);
};

/** `node` with each group replaced by what `edit` makes of it (a group, or a split that holds it). */
const mapGroups = (node: DockNode, edit: (group: Group) => DockNode): DockNode =>
  node.type === "tabs" ? edit(node) : { ...node, children: node.children.map((child) => mapGroups(child, edit)) };

/** `node` without the groups left empty and the splits left holding one node (that node in their place), as the area
 * tidies them: an emptied group is gone at once rather than counted as one beside the conversation until the area says
 * so. What is untouched keeps its identity. */
function tidy(node: DockNode): DockNode | undefined {
  if (node.type === "tabs") return node.panels.length ? node : undefined;
  const kept = node.children.flatMap((child, index) => {
    const tidied = tidy(child);
    return tidied ? [{ node: tidied, size: node.sizes?.[index] ?? null }] : [];
  });
  if (kept.length === node.children.length && kept.every((each, index) => each.node === node.children[index])) return node;
  if (kept.length <= 1) return kept[0]?.node;
  return { ...node, children: kept.map((each) => each.node), sizes: node.sizes && kept.map((each) => each.size) };
}

/** `layout`'s tree edited by `edit`, then tidied; whatever else the area put in it (a dock) is not the layout's, and goes. */
const mapCenter = (layout: DockAreaLayout, edit: (node: DockNode) => DockNode): DockAreaLayout => ({ center: tidy(edit(layout.center)) ?? { type: "tabs", panels: [] } });

/** `group` with its keys mapped by `edit` (a key renamed, or gone with `undefined`), its shown tab kept where it can be. */
function rekey(group: Group, edit: (key: string) => string | undefined): Group {
  const panels = group.panels.flatMap((key) => edit(key) ?? []);
  const active = group.panels[group.activeIndex ?? 0];
  const kept = active === undefined ? -1 : panels.indexOf(edit(active) ?? "");
  return { ...group, panels, activeIndex: kept >= 0 ? kept : Math.max(0, Math.min(group.activeIndex ?? 0, panels.length - 1)) };
}

const added = (group: Group, key: string): Group => ({ ...group, panels: [...group.panels, key], activeIndex: group.panels.length });

/** `node` with `key` in its first group, shown; a tree without one becomes a group of `key`. */
function appendFirst(node: DockNode, key: string): DockNode {
  if (node.type === "tabs") return added(node, key);
  const [first, ...rest] = node.children;
  return first ? { ...node, children: [appendFirst(first, key), ...rest] } : { type: "tabs", panels: [key] };
}

/** `layout` showing `key` in its group. Undefined when `key` is not in it. */
export function reveal(layout: DockAreaLayout, key: string): DockAreaLayout | undefined {
  if (!keysOf(layout).includes(key)) return undefined;
  return mapCenter(layout, (node) => mapGroups(node, (group) => (group.panels.includes(key) ? { ...group, activeIndex: group.panels.indexOf(key) } : group)));
}

/** `layout` with `key` after the tabs of its first group, shown (what puts back a conversation a layout lost). */
export const append = (layout: DockAreaLayout, key: string): DockAreaLayout => mapCenter(layout, (node) => appendFirst(node, key));

/** The group across the nearest side-by-side split from the group holding `key`: the first of what follows it, else the
 * last of what precedes it. A group over or under it is not beside it. */
function besideIn(node: DockNode, key: string): Group | undefined {
  if (node.type === "tabs") return undefined;
  const at = node.children.findIndex((child) => keysIn(child).includes(key));
  if (at < 0) return undefined;
  const inner = besideIn(node.children[at], key);
  if (inner || node.axis !== "horizontal") return inner;
  const after = node.children[at + 1];
  const before = node.children[at - 1];
  return (after && groupsIn(after)[0]) || (before && groupsIn(before).at(-1)) || undefined;
}

/**
 * `layout` showing `key`, opened beside the panel at `beside` (the conversation) when it is not in it already: a tab of
 * the group beside `beside`'s when there is one (across the nearest side-by-side split, the one after it first), as an
 * editor opens in the group beside the one in use; else a group of its own beside `beside`'s, the two splitting its room
 * evenly. A group under the conversation (a terminal split below) is not beside it.
 */
export function place(layout: DockAreaLayout, key: string, beside: string): DockAreaLayout {
  const shown = reveal(layout, key);
  if (shown) return shown;
  if (!keysOf(layout).includes(beside)) return append(layout, key);
  const next = besideIn(layout.center, beside);
  if (!next) return splitBeside(layout, beside, key, "right");
  return mapCenter(layout, (node) => mapGroups(node, (group) => (group === next ? added(group, key) : group)));
}

/** `layout` with `key` after the tabs of the group holding `beside`, shown (a bar's New tab). */
export const appendBeside = (layout: DockAreaLayout, beside: string, key: string) =>
  mapCenter(layout, (node) => mapGroups(node, (group) => (group.panels.includes(beside) ? added(group, key) : group)));

/** Where a split puts its new group: after the group split, beside it or under it (VS Code's Split Right and Down). */
export type SplitSide = "right" | "down";

/** `layout` with `key` alone in a new group on `side` of the group holding `beside`, shown there; the two share the
 * group's room evenly (a split with no sizes). */
export function splitBeside(layout: DockAreaLayout, beside: string, key: string, side: SplitSide): DockAreaLayout {
  const axis = side === "right" ? "horizontal" : "vertical";
  return mapCenter(layout, (node) =>
    mapGroups(node, (group) => (group.panels.includes(beside) ? { type: "split", axis, children: [group, { type: "tabs", panels: [key] }] } : group)),
  );
}

/** `layout` without `keys` (a closed tab, a session's panels). */
export const without = (layout: DockAreaLayout, keys: string[]): DockAreaLayout =>
  mapCenter(layout, (node) => mapGroups(node, (group) => rekey(group, (key) => (keys.includes(key) ? undefined : key))));

/** `layout` with every key renamed by `edit`, each panel where it was. */
export const rename = (layout: DockAreaLayout, edit: (key: string) => string): DockAreaLayout =>
  mapCenter(layout, (node) => mapGroups(node, (group) => ({ ...group, panels: group.panels.map(edit) })));

/** `layout` with `to` in `from`'s place (a launcher's choice); `to` there already stays where it is and `from` goes. Either way `to` shows. */
export function replace(layout: DockAreaLayout, from: string, to: string): DockAreaLayout {
  if (keysOf(layout).includes(to)) return reveal(without(layout, [from]), to) ?? layout;
  const next = mapCenter(layout, (node) => mapGroups(node, (group) => rekey(group, (key) => (key === from ? to : key))));
  return reveal(next, to) ?? next;
}

/**
 * `layout` as one tree: the panels of the docks Koi once kept on the center's right and bottom edges (VS Code's secondary
 * sidebar and panel) folded into it, beside the group holding `beside` (the conversation), the right dock's tree over the
 * bottom one's, so a layout saved with them opens with every panel it had. A dock with nothing in it goes; a center
 * without `beside` (the conversation once moved into a dock) gets the docks beside it whole. The area's own left dock is
 * never a layout's (`dock.tsx` parks pages there) and goes too.
 */
export function folded(layout: DockAreaLayout, beside: string): DockAreaLayout {
  const docks = [layout.right, layout.bottom].flatMap((dock) => (dock && keysIn(dock.layout).length ? [dock.layout] : []));
  if (!docks.length) return layout.left || layout.right || layout.bottom ? { center: layout.center } : layout;
  const side: DockNode = docks.length === 1 ? docks[0] : { type: "split", axis: "vertical", children: docks };
  const home = groupsIn(layout.center).find((group) => group.panels.includes(beside));
  if (!home) return { center: { type: "split", axis: "horizontal", children: [layout.center, side] } };
  return mapCenter(layout, (node) => mapGroups(node, (group) => (group === home ? { type: "split", axis: "horizontal", children: [group, side] } : group)));
}
