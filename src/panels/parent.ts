// "Open parent", the same for every agent's panel: the agent that started it, in its own panel. Offered only for a nested
// agent: one the main agent started has the conversation as its parent, beside its panel (under it on a phone, Back away).
import type { AgentNode } from "../conversation/agents";
import { panelOf } from "../conversation/agents-row";
import { openPanel } from "./index";
import type { Where } from "./kind";

export function openParent(where: Where, parent: AgentNode) {
  if (where.session) openPanel(where.host, where.session, panelOf(parent));
}
