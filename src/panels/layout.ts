// Pure edits of nsh's `DockAreaLayout`. Edits keep the ids of surviving nodes: the area knows a group by its id
// (see `upstream/dock-ids.ts`), so dropping them would make the groups again.
import type { DockAreaLayout, DockNode, DockPlacement } from "nsh/base";

/** The docks panels open into: the right one beside the conversation (VS Code's secondary sidebar), the bottom one under it. */
export type Side = "right" | "bottom";
/** Where a panel can open: a dock, or the center. */
export type Placement = Side | "center";

/** A tab group: the panels it holds, in tab order, one of them shown. */
type Group = Extract<DockNode, { type: "tabs" }>;

const docks = ["left", "right", "bottom"] as const;
/** Every region, the center first. */
export const regions = ["center", ...docks] as const;

/** A region's tree: the center's, or a dock's (none when the layout has no dock there). */
export const regionIn = (layout: DockAreaLayout, region: DockPlacement): DockNode | undefined =>
  region === "center" ? layout.center : (layout[region]?.layout ?? undefined);

export const keysIn = (node?: DockNode | null): string[] => (!node ? [] : node.type === "tabs" ? node.panels : node.children.flatMap(keysIn));

/** Every key in the layout: the center's, then the docks'. */
export const keysOf = (layout: DockAreaLayout) => (["center", ...docks] as const).flatMap((region) => keysIn(regionIn(layout, region)));

export const regionOf = (layout: DockAreaLayout, key: string): DockPlacement | undefined =>
  (["center", ...docks] as const).find((region) => keysIn(regionIn(layout, region)).includes(key));

/** The Koi dock a region is, if it is one (the docks panels open into; not the center, nor nsh's left). */
export const dockSideOf = (region: DockPlacement | undefined): Side | undefined => (region === "right" || region === "bottom" ? region : undefined);

export const groupsIn = (node?: DockNode | null): Group[] => (!node ? [] : node.type === "tabs" ? [node] : node.children.flatMap(groupsIn));

export const groupOf = (layout: DockAreaLayout, key: string) =>
  (["center", ...docks] as const).flatMap((region) => groupsIn(regionIn(layout, region))).find((group) => group.panels.includes(key));

/** The panels a tree shows: each group's shown tab. */
export const frontIn = (node?: DockNode | null): string[] => groupsIn(node).flatMap((group) => group.panels[group.activeIndex ?? 0] ?? []);

/** The tab groups along the top of a tree, from the left: in the center and the side docks, what carries the title bar's row. */
export const topGroupsIn = (node?: DockNode | null): Group[] => {
  if (!node) return [];
  if (node.type === "tabs") return [node];
  return node.axis === "horizontal" ? node.children.flatMap(topGroupsIn) : topGroupsIn(node.children[0]);
};

const mapGroups = (node: DockNode, edit: (group: Group) => Group): DockNode =>
  node.type === "tabs" ? edit(node) : { ...node, children: node.children.map((child) => mapGroups(child, edit)) };

function mapRegions(layout: DockAreaLayout, edit: (node: DockNode) => DockNode): DockAreaLayout {
  const next: DockAreaLayout = { ...layout, center: edit(layout.center) };
  for (const side of docks) {
    const dock = layout[side];
    if (dock) next[side] = { ...dock, layout: edit(dock.layout) };
  }
  return next;
}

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

/** `layout` showing `key` where it is: its group showing it, its dock open. Undefined when `key` is not in it. */
export function reveal(layout: DockAreaLayout, key: string): DockAreaLayout | undefined {
  const region = regionOf(layout, key);
  if (!region) return undefined;
  const select = (node: DockNode) => mapGroups(node, (group) => (group.panels.includes(key) ? { ...group, activeIndex: group.panels.indexOf(key) } : group));
  if (region === "center") return { ...layout, center: select(layout.center) };
  const dock = layout[region];
  return dock ? { ...layout, [region]: { ...dock, layout: select(dock.layout), open: true } } : undefined;
}

/** `layout` with the dock at `side` open or closed, as it is otherwise; a layout without that dock is as it was. */
export function withOpen(layout: DockAreaLayout, side: Side, open: boolean): DockAreaLayout {
  const dock = layout[side];
  return dock ? { ...layout, [side]: { ...dock, open } } : layout;
}

/** `layout` with `key` after the tabs of the first group at `placement`, shown; a dock missing there is made (`size` across), and opened. */
export function append(layout: DockAreaLayout, key: string, placement: Placement, size: (side: Side) => number): DockAreaLayout {
  if (placement === "center") return { ...layout, center: appendFirst(layout.center, key) };
  const dock = layout[placement];
  return { ...layout, [placement]: dock ? { ...dock, layout: appendFirst(dock.layout, key), open: true } : { layout: { type: "tabs", panels: [key] }, size: size(placement) } };
}

/** `layout` showing `key`: where it is, else appended at `placement`. */
export const show = (layout: DockAreaLayout, key: string, placement: Placement, size: (side: Side) => number) => reveal(layout, key) ?? append(layout, key, placement, size);

/** `layout` with `key` after the tabs of the group holding `beside`, shown (a bar's New tab). */
export const appendBeside = (layout: DockAreaLayout, beside: string, key: string) =>
  mapRegions(layout, (node) => mapGroups(node, (group) => (group.panels.includes(beside) ? added(group, key) : group)));

/** Where a split puts its new group: after the group split, beside it or under it (VS Code's Split Right and Down). */
export type SplitSide = "right" | "down";

/** `layout` with `key` alone in a new group on `side` of the group holding `beside`, shown there. */
export function splitBeside(layout: DockAreaLayout, beside: string, key: string, side: SplitSide): DockAreaLayout {
  const axis = side === "right" ? "horizontal" : "vertical";
  const split = (node: DockNode): DockNode => {
    if (node.type !== "tabs") return { ...node, children: node.children.map(split) };
    return node.panels.includes(beside) ? { type: "split", axis, children: [node, { type: "tabs", panels: [key] }] } : node;
  };
  return mapRegions(layout, split);
}

/** `layout` without `keys` (a closed tab, a session's panels); a dock left without panels closes. */
export function without(layout: DockAreaLayout, keys: string[]): DockAreaLayout {
  const next = mapRegions(layout, (node) => mapGroups(node, (group) => rekey(group, (key) => (keys.includes(key) ? undefined : key))));
  for (const side of docks) {
    const dock = next[side];
    if (dock && !keysIn(dock.layout).length) next[side] = { ...dock, open: false };
  }
  return next;
}

/** `layout` with every key renamed by `edit`, each panel where it was. */
export const rename = (layout: DockAreaLayout, edit: (key: string) => string): DockAreaLayout =>
  mapRegions(layout, (node) => mapGroups(node, (group) => ({ ...group, panels: group.panels.map(edit) })));

/** `layout` with `to` in `from`'s place (a launcher's choice); `to` there already stays where it is and `from` goes. Either way `to` shows. */
export function replace(layout: DockAreaLayout, from: string, to: string): DockAreaLayout {
  if (keysOf(layout).includes(to)) return reveal(without(layout, [from]), to) ?? layout;
  const next = mapRegions(layout, (node) => mapGroups(node, (group) => rekey(group, (key) => (key === from ? to : key))));
  return reveal(next, to) ?? next;
}
