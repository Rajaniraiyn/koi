import { Terminal } from "nsh-icon-lucide";
import { createAcpHarness } from "../harness/acp";
import { Claude, OpenAI } from "../ui/icons";
import { createClaudeCode, createCodex, type Harness, type PermissionMode } from "../harness";

export const agents = {
  "claude-code": { label: "Claude Code", icon: Claude, harness: createClaudeCode() },
  codex: { label: "Codex", icon: OpenAI, harness: createCodex() },
  opencode: {
    label: "OpenCode",
    icon: Terminal,
    harness: createAcpHarness({ id: "opencode", command: ["opencode", "acp"], install: "Install OpenCode on this machine and sign in through its CLI." }),
  },
};
export type Agent = keyof typeof agents;
export const isAgent = (id: string): id is Agent => Object.hasOwn(agents, id);
/** The agent a new session starts with until one is chosen. */
export const defaultAgent: Agent = "claude-code";
export const agentIds = Object.keys(agents).filter(isAgent);

/** Harness overrides for a host, including test adapters. */
export type Harnesses = Partial<Record<Agent, { harness: Harness }>>;
export type RegisteredHarnesses = Record<Agent, { harness: Harness }>;

export const permissionModesOf = (agent: Agent): readonly PermissionMode[] => agents[agent].harness.permissionModes;

/** One value per registered agent. */
export const eachAgent = <T>(make: (agent: Agent) => T): Record<Agent, T> =>
  Object.fromEntries(agentIds.map((agent) => [agent, make(agent)])) as Record<Agent, T>;

/** Each agent's mark. */
export const agentIcons = eachAgent((agent) => agents[agent].icon);
export async function gatherAgents<T>(make: (agent: Agent) => Promise<T>): Promise<Record<Agent, T>> {
  const entries = await Promise.all(agentIds.map(async (agent) => [agent, await make(agent)] as const));
  return Object.fromEntries(entries) as Record<Agent, T>;
}
