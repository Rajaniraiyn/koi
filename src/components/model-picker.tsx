// The composer's model picker, as T3 Code's: the trigger shows the agent's mark
// and the model's name; its popup has a rail of agents (and favorites) on the
// left and a searchable list of the chosen agent's models, older versions folded
// away under a row of their own. Search covers every agent. Once a session has
// started it keeps its agent: the other agent's tab and models are disabled.
// Mod+Shift+M opens it.
import { type Accessor, keymap, resource, signal, Storage, Text, View } from "nsh";
import { Button, Command, type CommandRef, Popover, Toggle, ToggleGroup } from "nsh/base";
import { Icon } from "nsh-icon";
import { Check, ChevronDown, ChevronRight, Search, Star } from "nsh-icon-lucide";
import { type Agent, agentIds, agents, type HarnessModel, type Host } from "../host";
import { agentIcons } from "../ui/brand-icons";
import { Tip } from "../ui/icon-button";
import { MenuTrigger } from "../ui/menu";
import { Spinner } from "../ui/spinner";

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

/** The host's models, per agent: one source for every composer. */
export function modelCatalog(host: Accessor<Host>) {
  return resource(host, async (each) => {
    const lists = await Promise.all(agentIds.map((agent) => each.models(agent).catch(() => [])));
    return Object.fromEntries(agentIds.map((agent, index) => [agent, catalogOf(lists[index])])) as ModelCatalog;
  });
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
const lockedReason = "Start a new session to switch agents";
const legacyRow = "\nolder";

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
};

export function ModelPicker(props: ModelPickerProps) {
  const open = signal(false);
  const chosenId = () => props.model ?? defaultModelOf(props.catalog?.[props.agent]);
  const chosen = () => props.catalog?.[props.agent].find((model) => model.id === chosenId());
  keymap.bind("mod+shift+m", () => props.catalog && open.set(true), { when: "always" });
  return (
    <If
      when={props.catalog}
      else={
        <View accessibilityLabel="Loading models" class="h-7 flex-row items-center gap-2 px-2">
          <Spinner size={12} />
          <Text class="text-sm text-muted-foreground">Loading models</Text>
        </View>
      }
    >
      {(catalog) => (
        <Popover
          open={open()}
          onOpenChange={(event) => open.set(event.open)}
          placement={props.placement ?? "bottom"}
          align="start"
          offset={6}
          margin={8}
          popupClass="h-80 w-105 max-w-full flex-row overflow-hidden rounded-lg border border-border bg-popover shadow-lg"
          trigger={<MenuTrigger icon={agentIcons[props.agent]} iconClass="text-foreground" label={chosen()?.label ?? "Model"} accessibilityLabel="Model" chevron />}
        >
          <Content catalog={catalog()} agent={props.agent} chosen={chosenId()} lockedAgent={props.lockedAgent} onChange={(agent, model) => (open.set(false), props.onChange(agent, model))} onClose={() => open.set(false)} />
        </Popover>
      )}
    </If>
  );
}

function Content(props: { catalog: ModelCatalog; agent: Agent; chosen: string | undefined; lockedAgent?: Agent; onChange: (agent: Agent, model: string) => void; onClose: () => void }) {
  const chosenModel = () => props.catalog[props.agent].find((model) => model.id === props.chosen);
  const tab = signal<Tab>(props.agent);
  const query = signal("");
  /** Older models shown: from the start when the chosen one is older. */
  const older = signal(Boolean(chosenModel()?.legacy));
  let command: CommandRef | undefined;
  const locked = (agent: Agent) => Boolean(props.lockedAgent && props.lockedAgent !== agent);
  const byKey = () => new Map(agentIds.flatMap((agent) => props.catalog[agent].map((model) => [keyOf(agent, model.id), { agent, model }] as const)));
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
  const tabs = (): Tab[] => [...(favorites().length ? (["favorites"] as const) : []), ...agentIds];
  const pick = (next: Tab) => {
    tab.set(next);
    older.set(false);
    query.set("");
    command?.focus();
  };
  return (
    <>
      <ToggleGroup axis="vertical" class="w-12 items-center gap-1 border-r border-border bg-muted/40 py-2">
        <Each of={tabs()} key={(each) => each}>
          {(each) => {
            const tabOf = (): { label: string; icon: string; disabled: boolean } => {
              const at = each();
              return at === "favorites" ? { label: "Favorites", icon: Star, disabled: false } : { label: agents[at].label, icon: agentIcons[at], disabled: locked(at) };
            };
            return (
              <View tooltip={<Tip label={tabOf().disabled ? lockedReason : tabOf().label} />}>
                <Toggle
                  pressed={tab() === each() && !query().trim()}
                  disabled={tabOf().disabled}
                  onChange={() => pick(each())}
                  accessibilityLabel={tabOf().disabled ? `${tabOf().label}: ${lockedReason}` : tabOf().label}
                  class="min-h-8 min-w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-hover focus-visible:bg-hover aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm disabled:opacity-40"
                >
                  <Icon icon={tabOf().icon} size={16} />
                </Toggle>
              </View>
            );
          }}
        </Each>
      </ToggleGroup>
      <Command
        ref={(ref) => (command = ref)}
        items={items()}
        query={query()}
        onQueryChange={(event) => query.set(event.query)}
        onSelect={({ id }) => {
          if (id === legacyRow) return older.update((shown) => !shown);
          const found = byKey().get(id);
          if (found && !locked(found.agent)) props.onChange(found.agent, found.model.id);
        }}
        onCancel={props.onClose}
        autoFocus
        placeholder={(() => {
          const at = tab();
          return at === "favorites" ? "Search models" : `Search ${agents[at].label} models`;
        })()}
        accessibilityLabel="Models"
        searchAccessibilityLabel="Search models"
        separator={false}
        class="min-w-0 flex-1"
        searchPrefix={<Icon icon={Search} size={14} class="text-muted-foreground" />}
        searchBarClass="flex-row items-center gap-2 border-b border-border px-3"
        searchClass="min-h-10 flex-1 text-sm text-foreground"
        listClass="flex-1 p-1"
        itemClass="group min-h-8 justify-center rounded-md px-2 focus:bg-accent disabled:opacity-40"
        groupClass="px-2 pt-2 pb-1"
        renderGroup={(group) => (
          <View class="flex-row items-center gap-1.5">
            <Icon icon={agentIcons[agentIds.find((agent) => agents[agent].label === group.heading) ?? "claude-code"]} size={12} class="text-muted-foreground" />
            <Text class="text-xs font-medium text-muted-foreground">{group.heading}</Text>
          </View>
        )}
        footer={
          <If when={props.lockedAgent && query().trim()}>
            <Text class="border-t border-border px-3 py-2 text-xs text-muted-foreground">{lockedReason}</Text>
          </If>
        }
        empty={<Text class="px-3 py-6 text-center text-sm text-muted-foreground">{tab() === "favorites" && !query().trim() ? "No favorites yet" : "No models match"}</Text>}
        renderItem={(entry) => {
          if (entry.id === legacyRow)
            return (
              <View class="w-full flex-row items-center gap-2">
                <Icon icon={older() ? ChevronDown : ChevronRight} size={14} class="text-muted-foreground" />
                <Text class="text-sm text-muted-foreground">{entry.label}</Text>
              </View>
            );
          const found = byKey().get(entry.id);
          const favorite = () => favorites().includes(entry.id);
          return (
            <View class="w-full min-w-0 flex-row items-center gap-2">
              <Icon icon={agentIcons[found?.agent ?? "claude-code"]} size={14} class="text-muted-foreground group-focus:text-accent-foreground" />
              <Text class="min-w-0 shrink text-sm text-popover-foreground line-clamp-1">{entry.label}</Text>
              <If when={entry.checked}>
                <Icon icon={Check} size={14} class="text-foreground" />
              </If>
              <View class="flex-1" />
              <Button
                accessibilityLabel={favorite() ? `Remove ${entry.label} from favorites` : `Add ${entry.label} to favorites`}
                disabled={entry.disabled}
                onPress={() => toggleFavorite(entry.id)}
                class={`size-6 items-center justify-center rounded-sm hover:bg-hover ${favorite() ? "" : "opacity-0 group-focus:opacity-100 group-hover:opacity-100"}`}
              >
                <Icon icon={Star} size={12} class={favorite() ? "text-warn" : "text-muted-foreground"} />
              </Button>
            </View>
          );
        }}
      />
    </>
  );
}
