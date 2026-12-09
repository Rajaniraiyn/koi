import { createAcpHarness } from "../harness/acp";
import { createClaudeCode, createCodex, type Harness, type PermissionMode } from "../harness";

export const agents = {
  "claude-code": { label: "Claude Code", harness: createClaudeCode() },
  codex: { label: "Codex", harness: createCodex() },
  opencode: {
    label: "OpenCode",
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

/** Whether the user may interrupt this agent's turn to send a message at once (`Harness.interrupts`). */
export const interruptsOf = (agent: Agent) => agents[agent].harness.interrupts === true;

export const permissionModesOf = (agent: Agent): readonly PermissionMode[] => agents[agent].harness.permissionModes;

/** `values` with one for every registered agent, or a failure naming the first agent without one. */
function everyAgent<T>(values: Partial<Record<Agent, T>>): Record<Agent, T> {
  const covers = (each: Partial<Record<Agent, T>>): each is Record<Agent, T> => agentIds.every((agent) => Object.hasOwn(each, agent));
  if (!covers(values)) throw new Error(`No value for ${agentIds.find((agent) => !Object.hasOwn(values, agent))}`);
  return values;
}

/** One value per registered agent. */
export function eachAgent<T>(make: (agent: Agent) => T): Record<Agent, T> {
  const values: Partial<Record<Agent, T>> = {};
  for (const agent of agentIds) values[agent] = make(agent);
  return everyAgent(values);
}

export async function gatherAgents<T>(make: (agent: Agent) => Promise<T>): Promise<Record<Agent, T>> {
  const values: Partial<Record<Agent, T>> = {};
  await Promise.all(agentIds.map(async (agent) => void (values[agent] = await make(agent))));
  return everyAgent(values);
}
