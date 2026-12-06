// The composer's model picker, as T3 Code's: the trigger shows the agent's mark
// and the model's name; its popup has a rail of agents (and favorites) on the
// left and a searchable list of the chosen agent's models, older versions folded
// away under a row of their own. Search covers every agent. Once a session has
// started it keeps its agent: the other agent's tab and models are disabled.
// Mod+Shift+M opens it. On iOS it is the system's menu (UIMenu) instead, a
// section per agent; on Android a bottom sheet of the same list, grouped by agent.
import { type Accessor, platform, resource, signal, Storage, Text, View } from "nsh";
import { Button, Command, type CommandRef, MenuButton, type MenuButtonItem, Popover, Sheet, Toggle, ToggleGroup } from "nsh/base";
import { Icon } from "nsh-icon";
import { Check, ChevronDown, ChevronRight, Search, Star } from "nsh-icon-lucide";
import { type Agent, agentIds, agents, type HarnessModel, type Health, type Host } from "../host";
import { focusComposer } from "../app/focus";
import { openSettings } from "../app/nav";
import { agentIcons } from "../ui/brand-icons";
import { Glyph } from "../ui/glyph";
import { appKey } from "../ui/app-keys";
import { Tip } from "../ui/icon-button";
import { MenuTrigger, menuKind } from "../ui/menu";
import { controlHeight, iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { terminal } from "../lib/platform";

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
async function catalogFrom(host: Host, fresh?: boolean) {
  const lists = await Promise.all(agentIds.map((agent) => host.models(agent, fresh).catch(() => [])));
  return Object.fromEntries(agentIds.map((agent, index) => [agent, catalogOf(lists[index])])) as ModelCatalog;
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

/** An agent that cannot run, in place of its models: why, Check again, and Settings' Providers. */
function AgentIssue(props: { agent: Agent; text: string; onCheckAgain: () => void }) {
  return (
    <View accessibilityLiveRegion="polite" class="items-center gap-3 px-4 py-6">
      <Text class="text-center text-sm text-muted-foreground">{props.text}</Text>
      <View class="flex-row gap-2">
        <Button accessibilityLabel="Check again" onPress={props.onCheckAgain} class={`${controlHeight} items-center justify-center rounded-(--radius-control) border border-border px-3 hover:bg-hover active:opacity-70`}>
          <Text class="text-sm font-medium text-foreground">Check again</Text>
        </Button>
        <Button accessibilityLabel="Open Settings" onPress={() => openSettings(props.agent)} class={`${controlHeight} items-center justify-center rounded-(--radius-control) px-3 hover:bg-hover active:opacity-70`}>
          <Text class="text-sm font-medium text-foreground">Open Settings</Text>
        </Button>
      </View>
    </View>
  );
}

/** The model an agent uses when none is chosen: the one it marks default, else its first. */
export const defaultModelOf = (models: CatalogModel[] | undefined) => (models?.find((model) => model.isDefault) ?? models?.find((model) => !model.legacy) ?? models?.[0])?.id;

/** Favorite models, as `agent\nid`, on this device. */
const favorites = signal<string[]>([]);
Storage.getItem("model-favorites").then((saved) => saved && favorites.set(JSON.parse(saved)));
const toggleFavorite = (key: string) => {
  favorites.update((list) => (list.includes(key) ? list.filter((each) => each !== key) : [...list, key]));
  void Storage.setItem("model-favorites", JSON.stringify(favorites()));
};

const keyOf = (agent: Agent, id: string) => `${agent}\n${id}`;
/** Every model by its key. */
const byKeyOf = (catalog: ModelCatalog) => new Map(agentIds.flatMap((agent) => catalog[agent].map((model) => [keyOf(agent, model.id), { agent, model }] as const)));
/** A favorite's row in a list that also has it under its agent: its own id, so the two differ. */
const favoritePrefix = "favorite\n";
const keyOfRow = (id: string) => (id.startsWith(favoritePrefix) ? id.slice(favoritePrefix.length) : id);
const lockedReason = "Start a new session to switch agents";
const legacyRow = "\nolder";
const favoritesLabel = "Favorites";

/** How the picker opens: drawn in a popover with its rail where there is room for it (the desktops, the web, the terminal), the system's menu on iOS, a sheet on Android (whose system menu has no sections' titles to group by). */
const presentation = menuKind !== "touch" ? "popover" : platform.os === "ios" ? "menu" : "sheet";

type Tab = Agent | "favorites";

export type ModelPickerProps = {
  /** Every agent's models; `undefined` while they load. */
  catalog: ModelCatalog | undefined;
  agent: Agent;
  /** The chosen model; none: the agent's default (`defaultModelOf`). */
  model: string | undefined;
  /** A started session's agent: the others cannot be chosen. */
  lockedAgent?: Agent;
  onChange: (agent: Agent, model: string) => void;
  placement?: "top" | "bottom";
  /** The agents that cannot run on the machine: said in place of their models. */
  agentIssues?: AgentIssues;
  /** A narrow composer: the trigger takes less of its row, the model's name cut short. */
  compact?: boolean;
};

export function ModelPicker(props: ModelPickerProps) {
  const open = signal(false);
  const chosenId = () => props.model ?? defaultModelOf(props.catalog?.[props.agent]);
  const chosen = () => props.catalog?.[props.agent].find((model) => model.id === chosenId());
  const locked = (agent: Agent) => Boolean(props.lockedAgent && props.lockedAgent !== agent);
  const choose = (catalog: ModelCatalog, id: string) => {
    const found = byKeyOf(catalog).get(keyOfRow(id));
    if (found && !locked(found.agent)) (open.set(false), props.onChange(found.agent, found.model.id));
  };
  if (presentation === "popover") appKey("mod+shift+m", () => props.catalog && open.set(true), { when: "always" });
  const trigger = () => (
    <MenuTrigger
      icon={agentIcons[props.agent]}
      iconClass="text-foreground"
      label={chosen()?.label ?? "Model"}
      accessibilityLabel="Model"
      // Its name and Mod+Shift+M where a pointer rests on it and the key is bound (the popover's desktops and web).
      tooltip={presentation === "popover" ? <Tip label={`Model: ${chosen()?.label ?? agents[props.agent].label}`} shortcut="mod+shift+m" /> : undefined}
      class={props.compact ? "max-w-44" : undefined}
      chevron
    />
  );
  const content = (catalog: ModelCatalog, grouped?: boolean) => (
    <Content catalog={catalog} agent={props.agent} chosen={chosenId()} lockedAgent={props.lockedAgent} grouped={grouped} agentIssues={props.agentIssues} onChange={(agent, model) => (open.set(false), props.onChange(agent, model))} onClose={() => open.set(false)} />
  );
  return (
    <If
      when={props.catalog}
      else={
        <View accessibilityLabel="Loading models" class="h-7 flex-row items-center gap-2 px-2">
          <Spinner size={iconSize.tiny} />
          <Text class="text-sm text-muted-foreground">Loading models</Text>
        </View>
      }
    >
      {(catalog) =>
        presentation === "menu" ? (
          <MenuButton
            items={systemMenu(catalog(), props.agent, chosenId(), locked)}
            title="Model"
            onSelect={({ id }) => choose(catalog(), id)}
            accessibilityLabel="Model"
            class="min-w-0 shrink"
          >
            {trigger()}
          </MenuButton>
        ) : presentation === "sheet" ? (
          <>
            <Button onPress={() => open.set(true)} accessibilityLabel="Model" class="min-w-0 shrink">
              {trigger()}
            </Button>
            <Sheet
              open={open()}
              onOpenChange={(event) => open.set(event.open)}
              side="bottom"
              detents={["medium", "large"]}
              grabber
              grabberClass="mx-auto my-2 h-1 w-9 rounded-full bg-border"
              grabberAccessibilityLabel="Models sheet height"
              popupClass="overflow-hidden rounded-t-(--radius-pane) bg-popover pb-[env(safe-area-inset-bottom)]"
              backdropClass="bg-scrim"
              accessibilityLabel="Models"
            >
              {content(catalog(), true)}
            </Sheet>
          </>
        ) : (
          <Popover
            open={open()}
            onOpenChange={(event) => open.set(event.open)}
            // Gone (a model chosen, Escape, a press outside), the focus goes back to the prompt.
            onClose={focusComposer}
            placement={props.placement ?? "bottom"}
            align="start"
            offset={6}
            margin={8}
            popupClass="h-80 w-105 max-w-full flex-row overflow-hidden rounded-(--radius) border border-border bg-popover shadow-lg"
            trigger={trigger()}
          >
            {content(catalog())}
          </Popover>
        )
      }
    </If>
  );
}

/** The models as iOS's system menu takes them: favorites first, then a section per agent, its older models in a submenu; the chosen one checked. */
function systemMenu(catalog: ModelCatalog, agent: Agent, chosen: string | undefined, locked: (agent: Agent) => boolean): MenuButtonItem[] {
  const row = (each: Agent, model: CatalogModel, id = keyOf(each, model.id)): MenuButtonItem => ({ id, label: model.label, checked: each === agent && model.id === chosen, disabled: locked(each) });
  const byKey = byKeyOf(catalog);
  const favorite = favorites().flatMap((key) => {
    const found = byKey.get(key);
    return found ? [row(found.agent, found.model, favoritePrefix + key)] : [];
  });
  return [
    ...(favorite.length ? [{ id: "favorites", label: favoritesLabel, inline: true, items: favorite }] : []),
    ...agentIds.map((each) => {
      const legacy = catalog[each].filter((model) => model.legacy);
      return {
        id: each,
        label: agents[each].label,
        inline: true,
        items: [
          ...catalog[each].filter((model) => !model.legacy).map((model) => row(each, model)),
          ...(legacy.length ? [{ id: keyOf(each, legacyRow), label: "Older models", items: legacy.map((model) => row(each, model)) }] : []),
        ],
      };
    }),
  ];
}

/** The picker's list; `grouped` (a phone's sheet): no rail, every agent's models under its own heading, favorites first. */
function Content(props: { catalog: ModelCatalog; agent: Agent; chosen: string | undefined; lockedAgent?: Agent; grouped?: boolean; agentIssues?: AgentIssues; onChange: (agent: Agent, model: string) => void; onClose: () => void }) {
  const chosenModel = () => props.catalog[props.agent].find((model) => model.id === props.chosen);
  const tab = signal<Tab>(props.agent);
  const query = signal("");
  /** Older models shown: from the start when the chosen one is older. */
  const older = signal(Boolean(chosenModel()?.legacy));
  let command: CommandRef | undefined;
  const locked = (agent: Agent) => Boolean(props.lockedAgent && props.lockedAgent !== agent);
  const byKey = () => byKeyOf(props.catalog);
  const item = (agent: Agent, model: CatalogModel, group?: string) => ({
    id: keyOf(agent, model.id),
    label: model.label,
    keywords: [model.id, agents[agent].label],
    group,
    checked: agent === props.agent && model.id === props.chosen,
    disabled: locked(agent),
  });
  const items = () => {
    // Searching covers every agent, the tab's (else the session's) first.
    const at = tab();
    const first = at === "favorites" ? props.agent : at;
    if (query().trim()) return [first, ...agentIds.filter((agent) => agent !== first)].flatMap((agent) => props.catalog[agent].map((model) => item(agent, model, agents[agent].label)));
    if (props.grouped) return groupedItems();
    if (issueShown()) return [];
    if (at === "favorites") return favorites().flatMap((key) => {
      const found = byKey().get(key);
      return found ? [item(found.agent, found.model)] : [];
    });
    const current = props.catalog[at].filter((model) => !model.legacy).map((model) => item(at, model));
    const legacy = props.catalog[at].filter((model) => model.legacy);
    if (!legacy.length) return current;
    const toggle = { id: legacyRow, label: older() ? "Hide older models" : `Older models (${legacy.length})`, group: undefined, keywords: [], checked: false, disabled: false };
    return [...current, toggle, ...(older() ? legacy.map((model) => item(at, model)) : [])];
  };
  /** Favorites, then each agent's models, older ones behind one row at the end. */
  const groupedItems = () => {
    const favorite = favorites().flatMap((key) => {
      const found = byKey().get(key);
      return found ? [{ ...item(found.agent, found.model, favoritesLabel), id: favoritePrefix + key }] : [];
    });
    const models = agentIds.flatMap((agent) => props.catalog[agent].filter((model) => older() || !model.legacy).map((model) => item(agent, model, agents[agent].label)));
    const legacy = agentIds.reduce((count, agent) => count + props.catalog[agent].filter((model) => model.legacy).length, 0);
    const toggle = { id: legacyRow, label: older() ? "Hide older models" : `Older models (${legacy})`, group: "More", keywords: [], checked: false, disabled: false };
    return [...favorite, ...models, ...(legacy ? [toggle] : [])];
  };
  /** The tab's agent cannot run: why, in place of its (empty) list. */
  const issueShown = () => {
    const at = tab();
    if (query().trim() || at === "favorites") return undefined;
    const text = props.agentIssues?.issues[at];
    return text ? { agent: at, text } : undefined;
  };
  const emptyText = () => {
    const at = tab();
    if (query().trim()) return "No models match";
    return at === "favorites" ? "No favorites yet" : `${agents[at].label} lists no models`;
  };
  const tabs = (): Tab[] => [...(favorites().length ? (["favorites"] as const) : []), ...agentIds];
  const pick = (next: Tab) => {
    tab.set(next);
    older.set(false);
    query.set("");
    command?.focus();
  };
  return (
    <>
      <If when={!props.grouped}>
        {/* A terminal draws no marks: its rail names the agents, as wide as their names. */}
        <ToggleGroup axis="vertical" class={`gap-1 border-r border-border bg-muted/40 py-2 ${terminal ? "items-stretch px-1" : "w-12 items-center"}`}>
          <Each of={tabs()} key={(each) => each}>
            {(each) => {
              const tabOf = (): { label: string; icon: string; disabled: boolean } => {
                const at = each();
                return at === "favorites" ? { label: favoritesLabel, icon: Star, disabled: false } : { label: agents[at].label, icon: agentIcons[at], disabled: locked(at) };
              };
              return (
                <View tooltip={<Tip label={tabOf().disabled ? lockedReason : tabOf().label} />}>
                  <Toggle
                    pressed={tab() === each() && !query().trim()}
                    disabled={tabOf().disabled}
                    onChange={() => pick(each())}
                    accessibilityLabel={tabOf().disabled ? `${tabOf().label}: ${lockedReason}` : tabOf().label}
                    class={`min-h-8 min-w-8 items-center justify-center rounded-(--radius-control) text-muted-foreground hover:bg-hover focus-visible:bg-hover aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm disabled:opacity-40 ${terminal ? "px-1" : ""}`}
                  >
                    <If when={terminal} else={<Icon icon={tabOf().icon} size={iconSize.base} />}>
                      <Text class="text-sm text-muted-foreground">{tabOf().label}</Text>
                    </If>
                  </Toggle>
                </View>
              );
            }}
          </Each>
        </ToggleGroup>
      </If>
      <Command
        ref={(ref) => (command = ref)}
        items={items()}
        query={query()}
        onQueryChange={(event) => query.set(event.query)}
        onSelect={({ id }) => {
          if (id === legacyRow) return older.update((shown) => !shown);
          const found = byKey().get(keyOfRow(id));
          if (found && !locked(found.agent)) props.onChange(found.agent, found.model.id);
        }}
        onCancel={props.onClose}
        // A phone's sheet opens to the list: the keyboard would cover it.
        autoFocus={!props.grouped}
        placeholder={(() => {
          const at = tab();
          return at === "favorites" ? "Search models" : `Search ${agents[at].label} models`;
        })()}
        accessibilityLabel="Models"
        searchAccessibilityLabel="Search models"
        separator={false}
        class="min-w-0 flex-1"
        searchPrefix={<Icon icon={Search} size={iconSize.small} class="text-muted-foreground" />}
        searchBarClass="flex-row items-center gap-2 border-b border-border px-3"
        searchClass="min-h-10 flex-1 text-sm text-foreground"
        listClass="flex-1 p-1"
        itemClass={`group ${props.grouped ? controlHeight : "min-h-8"} justify-center rounded-(--radius-control) px-2 focus:bg-accent disabled:opacity-40`}
        groupClass="px-2 pt-2 pb-1"
        renderGroup={(group) => (
          <View class="flex-row items-center gap-1.5">
            <If when={groupIcon(group.heading)}>{(icon) => <Icon icon={icon()} size={iconSize.tiny} class="text-muted-foreground" />}</If>
            <Text class="text-xs font-medium text-muted-foreground">{group.heading}</Text>
          </View>
        )}
        footer={
          <If when={props.lockedAgent && query().trim()}>
            <Text class="border-t border-border px-3 py-2 text-xs text-muted-foreground">{lockedReason}</Text>
          </If>
        }
        empty={
          <If when={issueShown()} else={<Text class="px-3 py-6 text-center text-sm text-muted-foreground">{emptyText()}</Text>}>
            {(issue) => <AgentIssue agent={issue().agent} text={issue().text} onCheckAgain={() => props.agentIssues?.onCheckAgain()} />}
          </If>
        }
        renderItem={(entry) => {
          if (entry.id === legacyRow)
            return (
              <View class="w-full flex-row items-center gap-2">
                <Glyph icon={older() ? ChevronDown : ChevronRight} size={iconSize.small} class="text-muted-foreground" />
                <Text class="text-sm text-muted-foreground">{entry.label}</Text>
              </View>
            );
          const key = keyOfRow(entry.id);
          const found = byKey().get(key);
          const favorite = () => favorites().includes(key);
          return (
            <View class="w-full min-w-0 flex-row items-center gap-2">
              <Icon icon={agentIcons[found?.agent ?? "claude-code"]} size={iconSize.small} class="text-muted-foreground group-focus:text-accent-foreground" />
              <Text class="min-w-0 shrink text-sm text-popover-foreground line-clamp-1">{entry.label}</Text>
              <If when={entry.checked}>
                <Glyph icon={Check} size={iconSize.small} class="text-foreground" />
              </If>
              <View class="flex-1" />
              <Button
                accessibilityLabel={favorite() ? `Remove ${entry.label} from favorites` : `Add ${entry.label} to favorites`}
                disabled={entry.disabled}
                onPress={() => toggleFavorite(key)}
                class={`size-6 items-center justify-center rounded-(--radius-control) hover:bg-hover ${favorite() || props.grouped ? "" : "opacity-0 group-focus:opacity-100 group-hover:opacity-100"}`}
              >
                <Icon icon={Star} size={iconSize.tiny} class={favorite() ? "text-warn" : "text-muted-foreground"} />
              </Button>
            </View>
          );
        }}
      />
    </>
  );
}

/** A section's mark: favorites' star, an agent's maker's. */
function groupIcon(heading: string) {
  if (heading === favoritesLabel) return Star;
  const agent = agentIds.find((each) => agents[each].label === heading);
  return agent && agentIcons[agent];
}
