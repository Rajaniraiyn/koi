// What a machine's agents tell about themselves: models, CLI health and slash commands. Models and health are slow, so each
// is asked once per launch (`remembered`): the last launch's answer shows until this launch's comes.
import { z } from "zod";
import { messageOf } from "../lib/errors";
import type { SandboxSession } from "../harness/sandbox";
import { effortSchema, type HarnessOptions } from "../harness/settings";
import { modelInputModalities } from "../harness/define";
import type { HarnessModel, Health, SlashCommand } from "../harness";
import { type Agent, eachAgent, gatherAgents, type RegisteredHarnesses } from "./agents";
import type { HostStorage } from "./storage";

export const modelsSchema = z.array(z.object({
  id: z.string(), label: z.string(), description: z.string().optional(), group: z.string().optional(), isDefault: z.boolean().optional(),
  effortLevels: z.array(effortSchema).optional(),
  inputModalities: z.array(z.enum(modelInputModalities)).optional(),
  inputModalityScope: z.literal("session").optional(),
}));
export const healthSchema = z.object({ installed: z.boolean(), version: z.string().optional(), signedIn: z.boolean().optional(), message: z.string() });
export const healthsSchema = z.object(eachAgent(() => healthSchema.optional()));

export function createCatalog(storage: HostStorage, harnesses: RegisteredHarnesses, sandbox: SandboxSession, home: string, options: (agent: Agent) => Promise<HarnessOptions | undefined>) {
  // Model, health and configuration discovery spawn native runtimes. A remote client or
  // a cross-harness search can request several at once.
  let active = 0;
  const pending: (() => void)[] = [];
  function probe<T>(ask: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const run = () => {
        active++;
        void Promise.resolve().then(ask).then(resolve, reject).finally(() => {
          active--;
          pending.shift()?.();
        });
      };
      if (active < 2) run();
      else pending.push(run);
    });
  }
  const knownModels = new Map<Agent, HarnessModel[]>();
  const models = eachAgent((agent) => storage.remembered(`models:${agent}`, modelsSchema, async () => {
    const listed = await probe(async () => harnesses[agent].harness.models(sandbox, home, await options(agent)));
    knownModels.set(agent, listed);
    return listed;
  }));
  const checks = eachAgent((agent) => storage.remembered(`health:${agent}`, healthSchema, () =>
    probe(async () => harnesses[agent].harness.health(sandbox, home, await options(agent))).catch((error): Health => ({ installed: false, message: messageOf(error) }))));
  const health = storage.remembered("health", healthsSchema, (): Promise<Record<Agent, Health>> =>
    gatherAgents((agent) => checks[agent].refresh()));
  const signInFailures = new Map<Agent, Health>();
  const commands = new Map<string, { fingerprint: string; list: Promise<SlashCommand[]> }>();
  return {
    async models(agent: Agent, fresh?: boolean, refresh?: boolean) {
      const listed = await (refresh ? models[agent].refresh() : models[agent].get(fresh));
      if (!knownModels.has(agent)) knownModels.set(agent, listed);
      return listed;
    },
    knownModel: (agent: Agent, id?: string) => knownModels.get(agent)?.find((model) => id ? model.id === id : model.isDefault),
    authentication(agent: Agent, failure?: string) {
      if (failure) signInFailures.set(agent, { installed: true, signedIn: false, message: failure });
      else if (signInFailures.delete(agent)) void checks[agent].refresh();
    },
    async health(refresh?: boolean, fresh?: boolean, agent?: Agent) {
      if (agent) {
        const check = checks[agent];
        const previous = signInFailures.get(agent);
        if (previous && !refresh) return { [agent]: previous };
        const status = await (refresh ? check.refresh() : check.get(fresh));
        if (refresh && signInFailures.get(agent) === previous) signInFailures.delete(agent);
        return { [agent]: signInFailures.get(agent) ?? status };
      }
      const previous = new Map(signInFailures);
      const statuses = await (refresh ? health.refresh() : health.get(fresh));
      if (refresh) for (const [kind, failure] of previous) if (signInFailures.get(kind) === failure) signInFailures.delete(kind);
      return signInFailures.size ? { ...statuses, ...Object.fromEntries(signInFailures) } : statuses;
    },
    options: (agent: Agent, workspace = home, model?: string) => {
      const harness = harnesses[agent]?.harness;
      return probe(async () => (await harness?.discoverOptions?.(sandbox, workspace, model)) ?? []);
    },
    /** Asked once per agent, workspace and effective discovery settings (again after a failure). */
    async slashCommands(agent: Agent, workspace: string) {
      const settings = await options(agent);
      const harness = harnesses[agent].harness;
      const key = JSON.stringify([agent, workspace]);
      const fingerprint = JSON.stringify(harness.options?.filter((field) => field.refreshCatalog).map(({ id }) => settings?.[id]) ?? []);
      const cached = commands.get(key);
      if (cached?.fingerprint === fingerprint) return cached.list;
      const entry = { fingerprint, list: probe(() => harness.commands(sandbox, workspace, settings)) };
      commands.set(key, entry);
      entry.list.catch(() => { if (commands.get(key) === entry) commands.delete(key); });
      return entry.list;
    },
  };
}
