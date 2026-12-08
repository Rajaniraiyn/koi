import { type Accessor, computed, signal, untracked } from "nsh";
import { z } from "zod";
import { type Agent, agentIds, agents, type HarnessModel, type Health, type Host } from "../host";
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
  const activeModels = queries.models(() => [host(), active()]);
  const activeHealth = queries.harnessHealth(() => [host(), active()]);
  type Extra = { models: ModelCatalog; health: Partial<Record<Agent, Health>> };
  const createExtra = () => ({ value: signal<Extra>({ models: {}, health: {} }), models: new Set<Agent>(), health: new Map<Agent, object>() });
  const extras = new WeakMap<Host, ReturnType<typeof createExtra>>();
  const extra = (machine: Host) => {
    const existing = extras.get(machine);
    if (existing) return existing;
    const kept = createExtra();
    extras.set(machine, kept);
    return kept;
  };
  const catalog = computed<ModelCatalog>(() => {
    const models = activeModels();
    const own = models ? catalogOf(models) : activeModels.error() ? [] : undefined;
    const cached = extra(host()).value().models;
    return { ...cached, [active()]: own ?? cached[active()] };
  });
  const issues = computed<AgentIssues["issues"]>(() => {
    const machine = host();
    const cached = extra(machine).value().health;
    const states = { ...cached, [active()]: activeHealth() ?? cached[active()] };
    return Object.fromEntries(agentIds.flatMap((agent) => {
      const issue = healthIssue(agent, states[agent], machine.name);
      return issue ? [[agent, issue]] : [];
    }));
  }, { equals: (before, after) => agentIds.every((agent) => before[agent] === after[agent]) });
  const askHealth = (machine: Host, agent: Agent, refresh: boolean) => {
    const kept = extra(machine);
    if (!refresh && kept.health.has(agent)) return;
    const request = {};
    kept.health.set(agent, request);
    void machine.health(refresh, true, agent).then((states) => {
      if (kept.health.get(agent) !== request) return;
      const health = states[agent];
      queries.harnessHealth.set([machine, agent], health);
      kept.value.update((value) => ({ ...value, health: { ...value.health, [agent]: health } }));
    }, () => {}).finally(() => { if (kept.health.get(agent) === request) kept.health.delete(agent); });
  };
  const load: LoadModels = (requested, checkHealth = false) => {
    const machine = untracked(host);
    const selected = untracked(active);
    const kept = extra(machine);
    for (const agent of requested) {
      if (checkHealth) askHealth(machine, agent, false);
      if (agent === selected) continue;
      if (!untracked(kept.value).models[agent] && !kept.models.has(agent)) {
        kept.models.add(agent);
        void queries.models.load(machine, agent).then(catalogOf, () => []).then((models) => {
          kept.models.delete(agent);
          kept.value.update((value) => ({ ...value, models: { ...value.models, [agent]: models } }));
        });
      }
    }
  };
  const check = (agent = untracked(active)) => {
    const machine = untracked(host);
    askHealth(machine, agent, true);
    if (agent === untracked(active)) {
      activeModels.refetch();
    } else {
      const kept = extra(machine);
      void machine.models(agent, true, true).then((models) => {
        queries.models.set([machine, agent], models);
        kept.value.update((value) => ({ ...value, models: { ...value.models, [agent]: catalogOf(models) } }));
      }, () => {});
    }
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
