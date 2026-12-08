// "Open parent", the same for every agent's panel: the agent that started it (its own panel), or, for one the main agent
// started, the reply that holds it, in its session with its agents open (and, on a phone, the conversation instead of
// this page).
import { openSession } from "../app/nav";
import { type AgentNode, agentIds } from "../conversation/agents";
import { panelOf } from "../conversation/agents-row";
import { disclosure } from "../conversation/disclosure";
import type { AgentMessage } from "../host/messages";
import { stacked } from "../ui/space";
import { openPanel } from "./index";
import { dockControls } from "./index";
import type { Where } from "./kind";

export function openParent(where: Where, node: Pick<AgentNode, "id">, parent: AgentNode | undefined, messages: readonly AgentMessage[]) {
  const session = where.session;
  if (!session) return;
  if (parent) return openPanel(where.host, session, panelOf(parent));
  openSession(where.host, session);
  const reply = messages.findLast((message) => message.parts.some((part) => part.type === "data-subagent" && part.id === node.id));
  const first = reply && agentIds(reply.parts)[0];
  if (first) disclosure({ host: where.host, session }).choose(`agents:${first}`, true);
  const dock = dockControls();
  if (dock && stacked() && dock.shown("right")) dock.toggle("right");
}
