// What new sessions start with: what the workspace last used, else the machine's defaults (Settings), else the last used
// agent and each agent's own model and default mode. A dangerous mode (one that skips approvals) is not carried over
// from a workspace's last session: a session starts in one only when the machine's defaults chose it.
import { z } from "zod";
import { type Agent, agentIds, defaultAgent, eachAgent, isAgent } from "./agents";
import type { HostStorage } from "./storage";
import { effortSchema, type Effort, type HarnessOption, type HarnessOptions, optionSchema, optionsSchema, type OptionValue } from "../harness/settings";
import type { PermissionMode } from "../harness";

export type WorkspaceDefaults = {
  agent: Agent;
  effort?: Effort;
  /** Per agent: its model (none: the agent's default) and a permission mode id from `permissionModesOf(agent)`. */
  agents: Record<Agent, { model?: string; permissionMode: string; options?: HarnessOptions }>;
};

/** A change to the machine's defaults: null clears the agent (use the last used) or a model (use the agent's default). */
export type DefaultsChange = { agent?: Agent | null; effort?: Effort; agents?: Partial<Record<Agent, { model?: string | null; permissionMode?: string; options?: Record<string, OptionValue | null> }>> };

// A removed harness may appear in older state. Keep every still-registered choice.
const agentSchema = z.string().refine(isAgent);
const storedAgent = z.string().transform((agent) => isAgent(agent) ? agent : undefined);
const savedDefaults = z.object({ model: z.string().optional(), permissionMode: z.string().optional(), options: optionsSchema.optional() });
const choiceSchema = z.object({
  agent: storedAgent.optional(),
  effort: effortSchema.optional(),
  agents: z.record(z.string(), savedDefaults).transform((values) => {
    const kept: Partial<Record<Agent, z.infer<typeof savedDefaults>>> = {};
    for (const [id, saved] of Object.entries(values)) if (isAgent(id)) kept[id] = saved;
    return kept;
  }).optional(),
});
type Choice = z.infer<typeof choiceSchema>;

export function createDefaults(storage: HostStorage, modesOf: (agent: Agent) => readonly PermissionMode[], fieldsOf: (agent: Agent) => readonly HarnessOption[] = () => []) {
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
        effort: saved.effort ?? machine.effort,
        agents: eachAgent((id) => {
          const own = saved.agents?.[id];
          const configured = machine.agents?.[id];
          return {
            model: own ? own.model : configured?.model,
            permissionMode: modeFor(id, own?.permissionMode, configured?.permissionMode),
            ...(configured?.options && { options: configured.options }),
          };
        }),
      };
    },
    lastUsed: () => !chosen().agent,
    remember({ workspace, agent, model, permissionMode, effort }: { workspace: string; agent: Agent; model?: string; permissionMode: string; effort?: Effort }) {
      const saved = used()[workspace] ?? {};
      used.set({ ...used(), [workspace]: { agent, effort, agents: { ...saved.agents, [agent]: { model, permissionMode } } } });
      lastAgent.set(agent);
    },
    /** A mode its agent does not have is not kept. */
    change(change: DefaultsChange, discovered: Partial<Record<Agent, readonly HarnessOption[]>> = {}) {
      const agents = { ...chosen().agents };
      for (const id of agentIds) {
        const next = change.agents?.[id];
        if (!next) continue;
        const was = agents[id] ?? {};
        const options = { ...was.options };
        for (const field of [...fieldsOf(id), ...(discovered[id] ?? [])]) {
          if (!next.options || !Object.hasOwn(next.options, field.id)) continue;
          const value = next.options[field.id];
          if (value === null) delete options[field.id];
          else Object.defineProperty(options, field.id, { value: optionSchema(field).parse(value), enumerable: true, writable: true, configurable: true });
        }
        agents[id] = {
          options: Object.keys(options).length ? options : undefined,
          model: next.model === undefined ? was.model : (next.model ?? undefined),
          permissionMode: next.permissionMode && modesOf(id).some((mode) => mode.id === next.permissionMode) ? next.permissionMode : was.permissionMode,
        };
      }
      chosen.set({ effort: change.effort === undefined ? chosen().effort : effortSchema.parse(change.effort), agent: change.agent === undefined ? chosen().agent : (change.agent ?? undefined), agents });
    },
  };
}
export type Defaults = ReturnType<typeof createDefaults>;
