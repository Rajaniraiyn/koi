// What a machine's agents tell about themselves: models, CLI health and slash commands. Models and health are slow, so each
// is asked once per launch (`remembered`): the last launch's answer shows until this launch's comes.
import { z } from "zod";
import { messageOf } from "../lib/errors";
import type { SandboxSession } from "../harness/sandbox";
import type { HarnessModel, Health, SlashCommand } from "../harness";
import { type Agent, eachAgent, gatherAgents, type RegisteredHarnesses } from "./agents";
import type { HostStorage } from "./storage";

export const modelsSchema = z.array(z.object({ id: z.string(), label: z.string(), description: z.string().optional(), isDefault: z.boolean().optional() }));
export const healthSchema = z.object({ installed: z.boolean(), version: z.string().optional(), signedIn: z.boolean().optional(), message: z.string() });
export const healthsSchema = z.object(eachAgent(() => healthSchema.optional()));

export function createCatalog(storage: HostStorage, harnesses: RegisteredHarnesses, sandbox: SandboxSession, home: string) {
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
  const models = eachAgent((agent) => storage.remembered(`models:${agent}`, modelsSchema, (): Promise<HarnessModel[]> =>
    probe(() => harnesses[agent].harness.models(sandbox, home))));
  const checks = eachAgent((agent) => storage.remembered(`health:${agent}`, healthSchema, () =>
    probe(() => harnesses[agent].harness.health(sandbox, home)).catch((error): Health => ({ installed: false, message: messageOf(error) }))));
  const health = storage.remembered("health", healthsSchema, (): Promise<Record<Agent, Health>> =>
    gatherAgents((agent) => checks[agent].refresh()));
  const commands = new Map<string, Promise<SlashCommand[]>>();
  return {
    models: (agent: Agent, fresh?: boolean, refresh?: boolean) => refresh ? models[agent].refresh() : models[agent].get(fresh),
    async health(refresh?: boolean, fresh?: boolean, agent?: Agent) {
      if (agent) {
        const check = checks[agent];
        return { [agent]: await (refresh ? check.refresh() : check.get(fresh)) };
      }
      return refresh ? health.refresh() : health.get(fresh);
    },
    options: (agent: Agent) => {
      const harness = harnesses[agent]?.harness;
      return probe(async () => (await harness?.discoverOptions?.(sandbox, home)) ?? []);
    },
    /** Asked once per agent and workspace (again after a failure). */
    slashCommands(agent: Agent, workspace: string) {
      const key = JSON.stringify([agent, workspace]);
      let listed = commands.get(key);
      if (!listed) {
        const asking = probe(() => harnesses[agent].harness.commands(sandbox, workspace));
        asking.catch(() => commands.delete(key));
        commands.set(key, (listed = asking));
      }
      return listed;
    },
  };
}
