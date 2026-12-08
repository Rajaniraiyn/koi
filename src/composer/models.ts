import { type Accessor, computed, type Signal, signal, untracked } from "nsh";
import { z } from "zod";
import { type Agent, agentIds, agents, type HarnessModel, type Health, type Host } from "../host";
import { eachAgent } from "../host/agents";
import { queries } from "../host/queries";
import { persisted } from "../lib/persisted";

/** A model as the picker lists it: `legacy` when a newer one of its family is listed. */
export type CatalogModel = HarnessModel & { legacy: boolean };
export type ModelCatalog = Partial<Record<Agent, CatalogModel[]>>;

/** Family and version from a label: "GPT-6.1 Terra" is family "gpt terra", version 6.1. */
function familyOf(label: string) {
  const version = label.match(/\d+(?:\.\d+)*/)?.[0];
  return { family: label.replace(/\d+(?:\.\d+)*/, "").replace(/[\s-]+/g, " ").trim().toLowerCase(), version: version?.split(".").map(Number) ?? [] };
}
const newer = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
};

/** Marks the models a newer one of the same family supersedes; drops the agent's "default" alias (a real model is always chosen). */
export function catalogOf(models: HarnessModel[]): CatalogModel[] {
  const listed = models.filter((model) => model.id !== "default");
  const newest = new Map<string, number[]>();
  for (const model of listed) {
    const { family, version } = familyOf(model.label);
    const series = JSON.stringify([model.group, family]);
    const best = newest.get(series);
    if (!best || newer(version, best)) newest.set(series, version);
  }
  return listed.map((model) => {
    const { family, version } = familyOf(model.label);
    return { ...model, legacy: newer(newest.get(JSON.stringify([model.group, family])) ?? [], version) };
  });
}

function healthIssue(agent: Agent, health: Health | undefined, machine: string) {
  if (!health) return undefined;
  if (!health.installed) return `${agents[agent].label} isn't installed on ${machine}`;
  if (health.signedIn === false) return `Sign in to ${agents[agent].label} in a terminal`;
  return undefined;
}

export type AgentIssues = { issues: Partial<Record<Agent, string>>; onCheckAgain: (agent: Agent) => void };
export type LoadModels = (agents: readonly Agent[], checkHealth?: boolean) => void;

/** Read the active harness first. The picker loads other harnesses on demand. */
export function modelCatalog(host: Accessor<Host>, active: Accessor<Agent>) {
  // Each composer remembers which harnesses it asked to display. The queries own their results and in-flight work.
  type Demand = Partial<Record<Agent, boolean>>;
  const requested = new WeakMap<Host, Signal<Demand>>();
  const watching = (machine: Host) => {
    const known = requested.get(machine);
    if (known) return known;
    const wanted = signal<Demand>({});
    requested.set(machine, wanted);
    return wanted;
  };
  const reads = eachAgent((agent) => {
    const args = (health = false) => () => {
      const machine = host();
      const wanted = watching(machine)()[agent];
      return agent === active() || (health ? wanted === true : wanted !== undefined) ? [machine, agent] as const : undefined;
    };
    const models = queries.models(args());
    return {
      models,
      catalog: computed(() => {
        const listed = models();
        return listed ? catalogOf(listed) : models.error() ? [] : undefined;
      }),
      health: queries.harnessHealth(args(true)),
    };
  });
  const catalog = computed<ModelCatalog>(() => {
    const result: ModelCatalog = {};
    for (const agent of agentIds) {
      const listed = reads[agent].catalog();
      if (listed) result[agent] = listed;
    }
    return result;
  });
  const issues = computed<AgentIssues["issues"]>(() => {
    const machine = host();
    return Object.fromEntries(agentIds.flatMap((agent) => {
      const issue = healthIssue(agent, reads[agent].health(), machine.name);
      return issue ? [[agent, issue]] : [];
    }));
  }, { equals: (before, after) => agentIds.every((agent) => before[agent] === after[agent]) });
  const load: LoadModels = (kinds, checkHealth = false) => {
    const machine = untracked(host);
    if (untracked(() => machine.connected?.()) !== false) {
      for (const agent of kinds) {
        void queries.models.load(machine, agent).catch(() => {});
        // The host can report a sign-in failure since the last picker open without doing a new native probe.
        if (checkHealth) void queries.harnessHealth.reload(machine, agent).catch(() => {});
      }
    }
    watching(machine).update((previous) => {
      let next = previous;
      for (const agent of kinds) {
        if (next[agent] === undefined || (checkHealth && !next[agent])) {
          if (next === previous) next = { ...previous };
          next[agent] = checkHealth;
        }
      }
      return next;
    });
  };
  const check = (agent = untracked(active)) => {
    reads[agent].models.refetch();
    reads[agent].health.refetch();
  };
  const picker = computed<AgentIssues>(() => ({ issues: issues(), onCheckAgain: check }));
  return Object.assign(catalog, { load, issues, check, picker });
}

export const defaultModelOf = (models: CatalogModel[] | undefined) => (models?.find((model) => model.isDefault) ?? models?.find((model) => !model.legacy) ?? models?.[0])?.id;

/** Favorite models, as `agent\nid`. */
export const favorites = persisted<string[]>("model-favorites", [], z.array(z.string()));
export const toggleFavorite = (key: string) => favorites.update((list) => (list.includes(key) ? list.filter((each) => each !== key) : [...list, key]));

export const keyOf = (agent: Agent, id: string) => `${agent}\n${id}`;
export const byKeyOf = (catalog: ModelCatalog) => new Map(agentIds.flatMap((agent) => (catalog[agent] ?? []).map((model) => [keyOf(agent, model.id), { agent, model }] as const)));
