// A conversation's panels: the arrangement the user made around it (a `DockAreaLayout`, edited with `layout.ts`) and the
// panels it holds, as plain data. Each conversation has one, like its draft: a session's (by its machine and id), or a
// new session's, by the workspace it starts in. This file is the model, pure: what a slot is, how its panels are keyed,
// the invariants every slot keeps (`settled`), and how one is kept between launches. `index.ts` stores them.
import { z } from "zod";
import type { DockAreaLayout, DockNode } from "nsh/base";
import { newDraftKey } from "../composer/drafts";
import type { Where } from "./kind";
import { type Panel, keyOf, panelSchema } from "./kinds";
import { append, keysIn, keysOf, regionIn, without } from "./layout";

/** The conversation's key in the layout; it is never closed. */
export const conversationKey = "conversation";

export type Slot = { layout: DockAreaLayout; panels: Record<string, Panel> };

/** What a conversation with nothing set up shows: itself, alone. */
export const emptySlot = (): Slot => ({ layout: { center: { type: "tabs", panels: [conversationKey] } }, panels: {} });

/** A slot's id: the machine and the session; a new session's, its draft's key (as its text is kept). */
export const slotId = (where: Where) => `${where.host.id}\n${where.session ?? newDraftKey(where.draft ?? where.workspace)}`;

/** A panel's key in the layout of the slot `where` is: its kind's (`keyOf`) and the slot, so no two slots share a key.
 * The area keeps a panel's content by its key: what another slot's panel holds (a page, a file's scroll) never shows in
 * this one, and a panel parked while its slot is away is found again by it. */
export const keyIn = (where: Where, panel: Panel) => `${keyOf(panel)}@${slotId(where)}`;

/** Whether the slot holds nothing but its conversation, so there is nothing to keep. */
export const isEmpty = (slot: Slot) => keysOf(slot.layout).every((key) => key === conversationKey);

/**
 * `slot` as every slot is: what no edit nor anything kept may break.
 * - The conversation is in the layout, and every other key has its panel and every panel its key.
 * - A dock without panels is closed: a dock shown is never empty (its new tab is the launcher, `toggleIn`).
 * - The left dock is the area's own (`dock.tsx` parks pages there), never a slot's.
 */
export function settled(slot: Slot): Slot {
  const listed = keysOf(slot.layout);
  const orphans = listed.filter((key) => key !== conversationKey && !slot.panels[key]);
  let layout = orphans.length ? without(slot.layout, orphans) : slot.layout;
  if (!keysOf(layout).includes(conversationKey)) layout = append(layout, conversationKey, "center", () => 0);
  const closed = (side: "right" | "bottom") => {
    const dock = layout[side];
    return dock && dock.open !== false && !keysIn(regionIn(layout, side)).length ? { ...dock, open: false } : dock;
  };
  const { left: _, ...rest } = layout;
  const kept = new Set(keysOf(layout));
  return {
    layout: { ...rest, right: closed("right"), bottom: closed("bottom") },
    panels: Object.fromEntries(Object.entries(slot.panels).filter(([key]) => kept.has(key))),
  };
}

const withoutIds = (node: DockNode): DockNode => {
  if (node.type === "tabs") return { type: "tabs", panels: node.panels, activeIndex: node.activeIndex };
  return { type: "split", axis: node.axis, children: node.children.map(withoutIds), sizes: node.sizes };
};

const nodeSchema: z.ZodType<DockNode> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.object({ type: z.literal("tabs"), id: z.number().optional(), panels: z.array(z.string()), activeIndex: z.number().optional() }),
    z.object({ type: z.literal("split"), id: z.number().optional(), axis: z.enum(["horizontal", "vertical"]), children: z.array(nodeSchema), sizes: z.array(z.number().nullable()).optional() }),
  ]),
);
const dockSchema = z.object({ layout: nodeSchema, size: z.number().nullish(), open: z.boolean().nullish(), collapsible: z.boolean().nullish() });

/**
 * A slot as kept: the layout (its nodes' ids are the area's, handed out again as it reads it), the panels that are valid
 * kinds with what their kind keeps. What the user cut out of the data it was kept as (an unknown panel) is gone, and the
 * rest is `settled`: a layout that lost a panel is whole again. No older format is read.
 */
export const slotSchema = z
  .object({
    layout: z.object({ center: nodeSchema, right: dockSchema.nullish(), bottom: dockSchema.nullish() }),
    panels: z.record(z.string(), z.unknown()),
  })
  .transform(({ layout, panels }): Slot => {
    const known = Object.fromEntries(Object.entries(panels).flatMap(([key, value]) => {
      const parsed = panelSchema.safeParse(value);
      return parsed.success ? [[key, parsed.data]] : [];
    }));
    const bare = (side: "right" | "bottom") => (layout[side] ? { ...layout[side], layout: withoutIds(layout[side].layout) } : undefined);
    return settled({ layout: { center: withoutIds(layout.center), right: bare("right"), bottom: bare("bottom") }, panels: known });
  });

/** Each panel as its kind keeps it, by the panel: an edit keeps the panels it did not change, so each is read once. */
const keptPanels = new WeakMap<Panel, Panel>();
function keptPanel(panel: Panel) {
  const known = keptPanels.get(panel);
  if (known) return known;
  const made = panelSchema.parse(panel);
  keptPanels.set(panel, made);
  return made;
}

/** What is written of `slot`: the panels as their kinds keep them; none for a slot with nothing to keep. */
export const kept = (slot: Slot): Slot | undefined =>
  isEmpty(slot) ? undefined : { layout: slot.layout, panels: Object.fromEntries(Object.entries(slot.panels).map(([key, panel]) => [key, keptPanel(panel)])) };
