import { createClaudeCode, createCodex, type Harness, type PermissionMode } from "../harness";

export const agents = {
  "claude-code": { label: "Claude Code", harness: createClaudeCode() },
  codex: { label: "Codex", harness: createCodex() },
};
export type Agent = keyof typeof agents;
export const agentIds = ["claude-code", "codex"] as const satisfies Agent[];

/** What `createHost` takes in place of `agents` (tests give echo harnesses). */
export type Harnesses = Record<Agent, { harness: Harness }>;

export const permissionModesOf = (agent: Agent): readonly PermissionMode[] => agents[agent].harness.permissionModes;

export const eachAgent = <T>(make: (agent: Agent) => T): Record<Agent, T> => ({ "claude-code": make("claude-code"), codex: make("codex") });
