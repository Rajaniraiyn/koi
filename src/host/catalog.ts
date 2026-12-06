// What a machine's agents tell about themselves: models, CLI health and slash commands. Models and health are slow, so each
// is asked once per launch (`remembered`): the last launch's answer shows until this launch's comes.
import { z } from "zod";
import { messageOf } from "../lib/errors";
import type { Experimental_SandboxSession as SandboxSession } from "@ai-sdk/provider-utils";
import type { HarnessModel, Health, SlashCommand } from "../harness";
import { type Agent, agentIds, eachAgent, type Harnesses } from "./agents";
import type { HostStorage } from "./storage";

export const modelsSchema = z.array(z.object({ id: z.string(), label: z.string(), description: z.string().optional(), isDefault: z.boolean().optional() }));
const healthSchema = z.object({ installed: z.boolean(), version: z.string().optional(), signedIn: z.boolean().optional(), message: z.string() });
export const healthsSchema = z.object({ "claude-code": healthSchema, codex: healthSchema });

export function createCatalog(storage: HostStorage, harnesses: Harnesses, sandbox: SandboxSession) {
  const models = eachAgent((agent) => storage.remembered(`models:${agent}`, modelsSchema, (): Promise<HarnessModel[]> => harnesses[agent].harness.models(sandbox)));
  const health = storage.remembered("health", healthsSchema, async (): Promise<Record<Agent, Health>> => {
    const ask = (agent: Agent) => harnesses[agent].harness.health(sandbox).catch((error): Health => ({ installed: false, message: messageOf(error) }));
    const asked = eachAgent(ask);
    const [claude, codex] = await Promise.all([asked["claude-code"], asked.codex]);
    return { "claude-code": claude, codex };
  });
  const commands = new Map<string, Promise<SlashCommand[]>>();
  // Asked after the first frame; a failure is asked again when the composer asks.
  setTimeout(() => {
    void health.get(true);
    for (const agent of agentIds) models[agent].get(true).catch(() => {});
  });
  return {
    /** The last launch's models until this launch's come; with `fresh`, waits for this launch's. */
    models: (agent: Agent, fresh?: boolean) => models[agent].get(fresh),
    /** As `models`; with `refresh`, asked again (waiting for it). */
    health: (refresh?: boolean, fresh?: boolean) => (refresh ? health.refresh() : health.get(fresh)),
    /** Asked once per agent and workspace (again after a failure). */
    slashCommands(agent: Agent, workspace: string) {
      const key = JSON.stringify([agent, workspace]);
      let listed = commands.get(key);
      if (!listed) {
        const asking = harnesses[agent].harness.commands(sandbox, workspace);
        asking.catch(() => commands.delete(key));
        commands.set(key, (listed = asking));
      }
      return listed;
    },
  };
}
