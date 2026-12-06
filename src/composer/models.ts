// What the model picker lists, apart from how it draws: every agent's models
// (a family's older versions marked), the agents' health, and the favorites.
import { type Accessor, resource } from "nsh";
import { z } from "zod";
import { type Agent, agentIds, agents, type HarnessModel, type Health, type Host } from "../host";
import { persisted } from "../lib/persisted";

/** A model as the picker lists it: `legacy` when a newer one of its family is listed. */
export type CatalogModel = HarnessModel & { legacy: boolean };
/** Every agent's models. */
export type ModelCatalog = Record<Agent, CatalogModel[]>;

/** A model's family and version, from its label: "Opus 4.7" is Opus 4.7, "GPT-6.1 Terra" GPT Terra 6.1. */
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
    const best = newest.get(family);
    if (!best || newer(version, best)) newest.set(family, version);
  }
  return listed.map((model) => {
    const { family, version } = familyOf(model.label);
    return { ...model, legacy: newer(newest.get(family) ?? [], version) };
  });
}

/** Every agent's models on `host`, as the picker lists them; `fresh`: this launch's answers, not the last launch's (`Host.models`). */
async function catalogFrom(host: Host, fresh?: boolean): Promise<ModelCatalog> {
  const listed = (agent: Agent) => host.models(agent, fresh).then(catalogOf, () => []);
  const [claudeCode, codex] = await Promise.all([listed("claude-code"), listed("codex")]);
  return { "claude-code": claudeCode, codex };
}

/**
 * The host's models, per agent: one source for every composer. At launch the lists the agents gave the last launch
 * show at once, and this launch's replace them once the agents answer (an updated CLI adds or drops models).
 */
export function modelCatalog(host: Accessor<Host>) {
  const catalog = resource(host, (each, { signal }) => {
    const first = catalogFrom(each);
    void first.then(() => catalogFrom(each, true)).then((fresh) => {
      if (!signal.aborted && JSON.stringify(fresh) !== JSON.stringify(catalog())) catalog.mutate(fresh);
    });
    return first;
  });
  return catalog;
}

/** Why an agent cannot run on `machine` now, as the composer says it; none while it is ready (or not checked yet). */
export function healthIssue(agent: Agent, health: Health | undefined, machine: string) {
  if (!health) return undefined;
  if (!health.installed) return `${agents[agent].label} isn't installed on ${machine}`;
  if (health.signedIn === false) return `Sign in to ${agents[agent].label} in a terminal`;
  return undefined;
}

/** What a picker says about the agents that cannot run, and how to check them again. */
export type AgentIssues = { issues: Partial<Record<Agent, string>>; onCheckAgain: () => void };

/**
 * The host's agents' health (`Host.health`, as Settings' Providers shows it), where a prompt is written: why an agent
 * cannot run, and `check`, which asks the machine again (and lists its models again).
 */
export function agentHealth(host: Accessor<Host>, catalog: { refetch(): void }) {
  const health = resource(host, (each, { refetching, signal }) => {
    const first = each.health(refetching).catch(() => undefined);
    // At launch what the last launch's check said (`Host.health`), then this launch's, once it answers.
    if (!refetching) void first.then(() => each.health(false, true)).then((fresh) => signal.aborted || health.mutate(fresh), () => {});
    return first;
  });
  const issues = () => {
    const known = health();
    return Object.fromEntries(agentIds.flatMap((agent) => {
      const issue = healthIssue(agent, known?.[agent], host().name);
      return issue ? [[agent, issue]] : [];
    }));
  };
  const check = () => (health.refetch(), catalog.refetch());
  return { issues, check, picker: (): AgentIssues => ({ issues: issues(), onCheckAgain: check }) };
}

/** The model an agent uses when none is chosen: the one it marks default, else its first. */
export const defaultModelOf = (models: CatalogModel[] | undefined) => (models?.find((model) => model.isDefault) ?? models?.find((model) => !model.legacy) ?? models?.[0])?.id;


/** Favorite models, as `agent\nid`, on this device. */
export const favorites = persisted<string[]>("model-favorites", [], z.array(z.string()));
export const toggleFavorite = (key: string) => favorites.update((list) => (list.includes(key) ? list.filter((each) => each !== key) : [...list, key]));

export const keyOf = (agent: Agent, id: string) => `${agent}\n${id}`;
/** Every model by its key. */
export const byKeyOf = (catalog: ModelCatalog) => new Map(agentIds.flatMap((agent) => catalog[agent].map((model) => [keyOf(agent, model.id), { agent, model }] as const)));
