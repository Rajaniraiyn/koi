// The agents a host runs: each harness serves every session of its kind.
import { createClaudeCode, createCodex, type Harness, type PermissionMode } from "../harness";

export const agents = {
  "claude-code": { label: "Claude Code", harness: createClaudeCode() },
  codex: { label: "Codex", harness: createCodex() },
};
export type Agent = keyof typeof agents;
export const agentIds = ["claude-code", "codex"] as const satisfies Agent[];

/** What `createHost` takes in place of `agents`: a harness per agent (tests give echo ones). */
export type Harnesses = Record<Agent, { harness: Harness }>;

/** `agent`'s own permission modes (Claude Code's, or Codex's approval presets), for a picker. */
export const permissionModesOf = (agent: Agent): readonly PermissionMode[] => agents[agent].harness.permissionModes;

/** One value per agent, made by `make`. */
export const eachAgent = <T>(make: (agent: Agent) => T): Record<Agent, T> => ({ "claude-code": make("claude-code"), codex: make("codex") });
