// The model picker's list: a rail of agents (and favorites) at the left and a
// searchable list of the tab's models, older versions folded under a row of
// their own. Search covers every agent. `grouped` (a phone's sheet) has no rail:
// every agent's models under its own heading, favorites first. An agent that
// cannot run says why in place of its models.
import { signal, Text, View } from "nsh";
import { Button, Command, type CommandRef, Toggle, ToggleGroup } from "nsh/base";
import { Icon } from "nsh-icon";
import { Check, ChevronDown, ChevronRight, Search, Star } from "nsh-icon-lucide";
import { type Agent, agentIds, agents } from "../host";
import { openSettings } from "../app/nav";
import { agentIcons } from "../ui/brand-icons";
import { Glyph } from "../ui/glyph";
import { Tip } from "../ui/icon-button";
import { controlHeight, iconSize } from "../ui/scale";
import { terminal } from "../lib/platform";
import { type AgentIssues, byKeyOf, type CatalogModel, favorites, keyOf, type ModelCatalog, toggleFavorite } from "./models";

/** A favorite's row in a list that also has it under its agent: its own id, so the two differ. */
const favoritePrefix = "favorite\n";
/** A row's model key, whether it is a favorite's row or its agent's. */
export const keyOfRow = (id: string) => (id.startsWith(favoritePrefix) ? id.slice(favoritePrefix.length) : id);
export const favoriteRow = (key: string) => favoritePrefix + key;
export const legacyRow = "\nolder";
export const favoritesLabel = "Favorites";
const lockedReason = "Start a new session to switch agents";

type Tab = Agent | "favorites";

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

/** A section's mark: favorites' star, an agent's maker's. */
function groupIcon(heading: string) {
  if (heading === favoritesLabel) return Star;
  const agent = agentIds.find((each) => agents[each].label === heading);
  return agent && agentIcons[agent];
}

/** The rail's tabs: favorites (once there are any), then each agent. A terminal draws no marks: its rail names the agents. */
function AgentRail(props: { tab: Tab; searching: boolean; locked: (agent: Agent) => boolean; onPick: (tab: Tab) => void }) {
  const tabs = (): Tab[] => [...(favorites().length ? (["favorites"] as const) : []), ...agentIds];
  return (
    <ToggleGroup axis="vertical" class={`gap-1 border-r border-border bg-muted/40 py-2 ${terminal ? "items-stretch px-1" : "w-12 items-center"}`}>
      <Each of={tabs()} key={(each) => each}>
        {(each) => {
          const look = (): { label: string; icon: string; disabled: boolean } => {
            const at = each();
            return at === "favorites" ? { label: favoritesLabel, icon: Star, disabled: false } : { label: agents[at].label, icon: agentIcons[at], disabled: props.locked(at) };
          };
          return (
            <View tooltip={<Tip label={look().disabled ? lockedReason : look().label} />}>
              <Toggle
                pressed={props.tab === each() && !props.searching}
                disabled={look().disabled}
                onChange={() => props.onPick(each())}
                accessibilityLabel={look().disabled ? `${look().label}: ${lockedReason}` : look().label}
                class={`min-h-8 min-w-8 items-center justify-center rounded-(--radius-control) text-muted-foreground hover:bg-hover focus-visible:bg-hover aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm disabled:opacity-40 ${terminal ? "px-1" : ""}`}
              >
                <If when={terminal} else={<Icon icon={look().icon} size={iconSize.base} />}>
                  <Text class="text-sm text-muted-foreground">{look().label}</Text>
                </If>
              </Toggle>
            </View>
          );
        }}
      </Each>
    </ToggleGroup>
  );
}

export function ModelList(props: {
  catalog: ModelCatalog;
  agent: Agent;
  chosen: string | undefined;
  lockedAgent?: Agent;
  grouped?: boolean;
  agentIssues?: AgentIssues;
  onChange: (agent: Agent, model: string) => void;
  onClose: () => void;
}) {
  const chosenModel = () => props.catalog[props.agent].find((model) => model.id === props.chosen);
  const tab = signal<Tab>(props.agent);
  const query = signal("");
  const searching = () => query().trim() !== "";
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
  const olderToggle = (count: number, group?: string) => ({ id: legacyRow, label: older() ? "Hide older models" : `Older models (${count})`, group, keywords: [], checked: false, disabled: false });
  /** The favorites' rows, each under the favorites' own id. */
  const favoriteItems = (group?: string) =>
    favorites().flatMap((key) => {
      const found = byKey().get(key);
      return found ? [{ ...item(found.agent, found.model, group), id: favoriteRow(key) }] : [];
    });
  /** The tab's agent cannot run: why, in place of its (empty) list. */
  const issue = () => {
    const at = tab();
    const text = !searching() && at !== "favorites" ? props.agentIssues?.issues[at] : undefined;
    return text && at !== "favorites" ? { agent: at, text } : undefined;
  };
  const items = () => {
    const at = tab();
    // Searching covers every agent, the tab's (else the session's) first.
    if (searching()) {
      const first = at === "favorites" ? props.agent : at;
      return [first, ...agentIds.filter((agent) => agent !== first)].flatMap((agent) => props.catalog[agent].map((model) => item(agent, model, agents[agent].label)));
    }
    if (props.grouped) {
      const models = agentIds.flatMap((agent) => props.catalog[agent].filter((model) => older() || !model.legacy).map((model) => item(agent, model, agents[agent].label)));
      const legacy = agentIds.reduce((count, agent) => count + props.catalog[agent].filter((model) => model.legacy).length, 0);
      return [...favoriteItems(favoritesLabel), ...models, ...(legacy ? [olderToggle(legacy, "More")] : [])];
    }
    if (issue()) return [];
    if (at === "favorites") return favoriteItems();
    const current = props.catalog[at].filter((model) => !model.legacy).map((model) => item(at, model));
    const legacy = props.catalog[at].filter((model) => model.legacy);
    return legacy.length ? [...current, olderToggle(legacy.length), ...(older() ? legacy.map((model) => item(at, model)) : [])] : current;
  };
  const emptyText = () => {
    const at = tab();
    if (searching()) return "No models match";
    return at === "favorites" ? "No favorites yet" : `${agents[at].label} lists no models`;
  };
  const pick = (next: Tab) => {
    tab.set(next);
    older.set(false);
    query.set("");
    command?.focus();
  };
  const placeholder = () => {
    const at = tab();
    return at === "favorites" ? "Search models" : `Search ${agents[at].label} models`;
  };
  return (
    <>
      <If when={!props.grouped}>
        <AgentRail tab={tab()} searching={searching()} locked={locked} onPick={pick} />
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
        placeholder={placeholder()}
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
          <If when={props.lockedAgent && searching()}>
            <Text class="border-t border-border px-3 py-2 text-xs text-muted-foreground">{lockedReason}</Text>
          </If>
        }
        empty={
          <If when={issue()} else={<Text class="px-3 py-6 text-center text-sm text-muted-foreground">{emptyText()}</Text>}>
            {(shown) => <AgentIssue agent={shown().agent} text={shown().text} onCheckAgain={() => props.agentIssues?.onCheckAgain()} />}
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
          const favorite = () => favorites().includes(key);
          return (
            <View class="w-full min-w-0 flex-row items-center gap-2">
              <Icon icon={agentIcons[byKey().get(key)?.agent ?? "claude-code"]} size={iconSize.small} class="text-muted-foreground group-focus:text-accent-foreground" />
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
