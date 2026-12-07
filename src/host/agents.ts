import { Claude, OpenAI } from "../ui/icons";
import { createClaudeCode, createCodex, type Harness, type PermissionMode } from "../harness";

export const agents = {
  "claude-code": { label: "Claude Code", harness: createClaudeCode() },
  codex: { label: "Codex", harness: createCodex() },
};
export type Agent = keyof typeof agents;
/** Each agent's mark. */
export const agentIcons: Record<Agent, string> = { "claude-code": Claude, codex: OpenAI };
export const isAgent = (id: string): id is Agent => id in agents;
/** Every agent, in the order `agents` lists them. */
/** The agent a new session starts with until one is chosen. */
export const defaultAgent: Agent = "claude-code";
export const agentIds = Object.keys(agents).filter(isAgent);

/** What `createHost` takes in place of `agents` (tests give echo harnesses). */
export type Harnesses = Record<Agent, { harness: Harness }>;

export const permissionModesOf = (agent: Agent): readonly PermissionMode[] => agents[agent].harness.permissionModes;

/** One value per agent: the one place besides `agents` and `agentIcons` that names them, so a new agent fails the build here. */
export const eachAgent = <T>(make: (agent: Agent) => T): Record<Agent, T> => ({ "claude-code": make("claude-code"), codex: make("codex") });
