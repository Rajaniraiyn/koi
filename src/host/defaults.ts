// What new sessions start with. A workspace remembers what its sessions last used (agent, and per agent the model and
// permission mode); where it remembers nothing, the machine's own defaults (set in Settings) apply, and where those
// choose nothing, the agent last used anywhere and each agent's own model and default mode.
import { z } from "zod";
import { type Agent, agentIds, eachAgent } from "./agents";
import type { HostStorage } from "./storage";
import type { PermissionMode } from "../harness";

/** What a workspace's new sessions start with: the agent last used there, and for each agent the model and permission mode last used there. */
export type WorkspaceDefaults = {
  agent: Agent;
  /** Per agent: its model (none: the agent's own default) and its permission mode (an id of `permissionModesOf(agent)`). */
  agents: Record<Agent, { model?: string; permissionMode: string }>;
};

/** A change to a machine's defaults (`setDefaults`): an agent (null: the last used), and per agent a model (null: the agent's own default) or a permission mode. */
export type DefaultsChange = { agent?: Agent | null; agents?: Partial<Record<Agent, { model?: string | null; permissionMode?: string }>> };

const agentSchema = z.enum(agentIds);
/** What was chosen, for a workspace or the machine: all of it optional. */
const choiceSchema = z.object({
  agent: agentSchema.optional(),
  agents: z.partialRecord(agentSchema, z.object({ model: z.string().optional(), permissionMode: z.string().optional() })).optional(),
});
type Choice = z.infer<typeof choiceSchema>;

export function createDefaults(storage: HostStorage, modesOf: (agent: Agent) => readonly PermissionMode[]) {
  /** The agent the last session anywhere used: a new workspace's first. (Once kept as bare text, not JSON.) */
  const lastAgent = storage.persisted<Agent>("agent", "claude-code", agentSchema, (saved) => saved);
  const used = storage.persisted<Record<string, Choice>>("workspace-defaults", {}, z.record(z.string(), choiceSchema));
  const chosen = storage.persisted<Choice>("defaults", {}, choiceSchema);

  /** `mode` if `agent` has it, else the agent's own default. */
  const modeFor = (agent: Agent, mode?: string) => {
    const modes = modesOf(agent);
    return (modes.find((each) => each.id === mode) ?? modes.find((each) => each.isDefault) ?? modes[0])?.id ?? "";
  };
  return {
    /** Resolves once what the last launch kept is in. */
    loaded: Promise.all([lastAgent.loaded, used.loaded, chosen.loaded]).then(() => {}),
    /** What new sessions in `workspace` (none: in a workspace that remembers nothing) start with. */
    of(workspace?: string): WorkspaceDefaults {
      const saved = (workspace ? used()[workspace] : undefined) ?? {};
      const machine = chosen();
      const agent = saved.agent ?? machine.agent ?? lastAgent();
      return {
        agent,
        agents: eachAgent((id) => {
          const own = saved.agents?.[id];
          return { model: own ? own.model : machine.agents?.[id]?.model, permissionMode: modeFor(id, own?.permissionMode ?? machine.agents?.[id]?.permissionMode) };
        }),
      };
    },
    /** Whether the machine's defaults choose no agent: new workspaces follow the last used. */
    lastUsed: () => !chosen().agent,
    /** A session's agent, model and mode become its workspace's defaults, and its agent the last used. */
    remember({ workspace, agent, model, permissionMode }: { workspace: string; agent: Agent; model?: string; permissionMode: string }) {
      const saved = used()[workspace] ?? {};
      used.set({ ...used(), [workspace]: { agent, agents: { ...saved.agents, [agent]: { model, permissionMode } } } });
      lastAgent.set(agent);
    },
    /** Applies `change` to the machine's defaults; a mode its agent does not have is not kept. */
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
