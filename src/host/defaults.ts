// What new sessions start with: what the workspace last used, else the machine's defaults (Settings), else the last used
// agent and each agent's own model and default mode. A dangerous mode (one that skips approvals) is not carried over
// from a workspace's last session: a session starts in one only when the machine's defaults chose it.
import { z } from "zod";
import { type Agent, agentIds, defaultAgent, eachAgent, isAgent } from "./agents";
import type { HostStorage } from "./storage";
import type { PermissionMode } from "../harness";

export type WorkspaceDefaults = {
  agent: Agent;
  /** Per agent: its model (none: the agent's default) and a permission mode id from `permissionModesOf(agent)`. */
  agents: Record<Agent, { model?: string; permissionMode: string }>;
};

/** A change to the machine's defaults: null clears the agent (use the last used) or a model (use the agent's default). */
export type DefaultsChange = { agent?: Agent | null; agents?: Partial<Record<Agent, { model?: string | null; permissionMode?: string }>> };

const agentSchema = z.string().refine(isAgent);
const choiceSchema = z.object({
  agent: agentSchema.optional(),
  agents: z.partialRecord(agentSchema, z.object({ model: z.string().optional(), permissionMode: z.string().optional() })).optional(),
});
type Choice = z.infer<typeof choiceSchema>;

export function createDefaults(storage: HostStorage, modesOf: (agent: Agent) => readonly PermissionMode[]) {
  const lastAgent = storage.persisted<Agent>("agent", defaultAgent, agentSchema);
  const used = storage.persisted<Record<string, Choice>>("workspace-defaults", {}, z.record(z.string(), choiceSchema));
  const chosen = storage.persisted<Choice>("defaults", {}, choiceSchema);

  const modeFor = (agent: Agent, used?: string, machine?: string) => {
    const modes = modesOf(agent);
    const kept = modes.find((each) => each.id === used && !each.dangerous) ?? modes.find((each) => each.id === machine);
    return (kept ?? modes.find((each) => each.isDefault) ?? modes[0])?.id ?? "";
  };
  return {
    loaded: Promise.all([lastAgent.loaded, used.loaded, chosen.loaded]).then(() => {}),
    of(workspace?: string): WorkspaceDefaults {
      const saved = (workspace ? used()[workspace] : undefined) ?? {};
      const machine = chosen();
      const agent = saved.agent ?? machine.agent ?? lastAgent();
      return {
        agent,
        agents: eachAgent((id) => {
          const own = saved.agents?.[id];
          return { model: own ? own.model : machine.agents?.[id]?.model, permissionMode: modeFor(id, own?.permissionMode, machine.agents?.[id]?.permissionMode) };
        }),
      };
    },
    lastUsed: () => !chosen().agent,
    remember({ workspace, agent, model, permissionMode }: { workspace: string; agent: Agent; model?: string; permissionMode: string }) {
      const saved = used()[workspace] ?? {};
      used.set({ ...used(), [workspace]: { agent, agents: { ...saved.agents, [agent]: { model, permissionMode } } } });
      lastAgent.set(agent);
    },
    /** A mode its agent does not have is not kept. */
    change(change: DefaultsChange) {
      const agents = { ...chosen().agents };
      for (const id of agentIds) {
        const next = change.agents?.[id];
        if (!next) continue;
        const was = agents[id] ?? {};
        agents[id] = {
          model: next.model === undefined ? was.model : (next.model ?? undefined),
          permissionMode: next.permissionMode && modesOf(id).some((mode) => mode.id === next.permissionMode) ? next.permissionMode : was.permissionMode,
        };
      }
      chosen.set({ agent: change.agent === undefined ? chosen().agent : (change.agent ?? undefined), agents });
    },
  };
}
export type Defaults = ReturnType<typeof createDefaults>;
