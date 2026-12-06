// The model picker's two forms (`ChoiceSurface`), each made for its input and room:
// - `ModelBrowser`, a pointer's or keyboard's popover, T3 Code's web picker's way: a rail of favorites and agents beside
//   a dense, searchable list (`Command`) of the rail's models, older ones behind one row; a search covers every agent.
// - `ModelSections`, a finger's sheet in a compact room, sectioned the way T3 Code's and opencode's mobile pickers
//   are: one surface, a quiet header per agent (the session's first), its current models under it and its older ones
//   folded behind one quiet row; favorites first, long pressed into place.
// Once a started session keeps its agent, the others are disabled in the rail and show only their header in the sheet.
// The chosen row is filled, never ticked (`picker.tsx`).
import { effect, keymap, signal, Text, untracked, View } from "nsh";
import { Button, Command, type CommandRef, Toggle, ToggleGroup } from "nsh/base";
import { ChevronDown, ChevronRight, Search, Star } from "nsh-icon-lucide";
import { type Agent, agentIds, agents } from "../host";
import { cells } from "../lib/traits";
import { feedback } from "../app/feedback";
import { openSettings } from "../app/nav";
import { agentIcons } from "../ui/brand-icons";
import { ChoiceRow, ChoiceSection, QuietRow } from "../ui/picker";
import { Tip } from "../ui/button";
import { Glyph, Icon } from "../ui/glyph";
import { controlHeight, iconSize } from "../ui/scale";
import { focusRing, hover, press } from "../ui/states";
import { type } from "../ui/type";
import { type AgentIssues, byKeyOf, type CatalogModel, favorites, keyOf, type ModelCatalog, toggleFavorite } from "./models";

type Entry = { agent: Agent; model: CatalogModel };

/** Why an agent cannot run, under its header, with what fixes it. */
function AgentIssue(props: { agent: Agent; text: string; onCheckAgain: () => void }) {
  // Read in the bindings, so the wash and the press follow the input.
  const action = () => `${controlHeight} items-center justify-center rounded-(--radius-control) px-3 ${hover("hover:bg-hover")} ${press.fill()} ${press.give} ${focusRing}`;
  return (
    <View accessibilityLiveRegion="polite" class="gap-1 px-3 pb-1">
      <Text class={`${type.body} text-muted-foreground`}>{props.text}</Text>
      <View class="-mx-3 flex-row">
        <Button accessibilityLabel="Check again" onPress={props.onCheckAgain} class={action()}>
          <Text class={`${type.label} font-medium text-foreground`}>Check again</Text>
        </Button>
        <Button accessibilityLabel="Open Settings" onPress={() => openSettings(props.agent)} class={action()}>
          <Text class={`${type.label} font-medium text-foreground`}>Open Settings</Text>
        </Button>
      </View>
    </View>
  );
}

export function ModelSections(props: {
  catalog: ModelCatalog;
  agent: Agent;
  chosen?: string;
  lockedAgent?: Agent;
  agentIssues?: AgentIssues;
  onChange: (agent: Agent, model: string) => void;
}) {
  /** The agents whose older models show. */
  const older = signal<Agent[]>([]);
  const locked = (agent: Agent) => Boolean(props.lockedAgent && props.lockedAgent !== agent);
  const order = () => [props.agent, ...agentIds.filter((agent) => agent !== props.agent)];
  const issue = (agent: Agent) => props.agentIssues?.issues[agent];
  const shown = (agent: Agent) => props.catalog[agent].filter((model) => !model.legacy || older().includes(agent));
  const favorite = (): Entry[] => {
    const byKey = byKeyOf(props.catalog);
    return favorites().flatMap((key) => byKey.get(key) ?? []);
  };

  // A finger favorites a model by long pressing its row, with a haptic; the Favorites section shows what it did.
  const Row = (row: { entry: Entry; detail?: string }) => {
    const key = keyOf(row.entry.agent, row.entry.model.id);
    return (
      <ChoiceRow
        choice={{ id: key, label: row.entry.model.label, detail: row.detail ?? row.entry.model.description, disabled: locked(row.entry.agent) }}
        checked={row.entry.agent === props.agent && row.entry.model.id === props.chosen}
        onPress={() => !locked(row.entry.agent) && props.onChange(row.entry.agent, row.entry.model.id)}
        onLongPress={() => (toggleFavorite(key), feedback.longPressed())}
      />
    );
  };

  const AgentSection = (section: { agent: Agent }) => {
    const legacy = () => props.catalog[section.agent].filter((model) => model.legacy).length;
    const open = () => older().includes(section.agent);
    return (
        <ChoiceSection label={agents[section.agent].label} icon={agentIcons[section.agent]} note={locked(section.agent) ? "New sessions only" : undefined}>
          <If when={!locked(section.agent)}>
            <If when={issue(section.agent)} else={
              <If when={props.catalog[section.agent].length} else={<Text class={`px-3 pb-1 ${type.body} text-muted-foreground`}>No models listed</Text>}>
                <Each of={shown(section.agent)} key={(model) => model.id}>
                  {(model) => <Row entry={{ agent: section.agent, model: model() }} />}
                </Each>
                <If when={legacy()}>
                  <QuietRow
                    label={open() ? "Hide older models" : "Older models"}
                    accessibilityLabel={`${open() ? "Hide older" : "Older"} ${agents[section.agent].label} models`}
                    onPress={() => older.update((all) => (open() ? all.filter((agent) => agent !== section.agent) : [...all, section.agent]))}
                  />
                </If>
              </If>
            }>
              {(text) => <AgentIssue agent={section.agent} text={text()} onCheckAgain={() => props.agentIssues?.onCheckAgain()} />}
            </If>
          </If>
        </ChoiceSection>
    );
  };

  return (
    <>
      <If when={favorite().length}>
        <ChoiceSection label="Favorites">
          <Each of={favorite()} key={(entry) => keyOf(entry.agent, entry.model.id)}>
            {(entry) => <Row entry={entry()} detail={agents[entry().agent].label} />}
          </Each>
        </ChoiceSection>
      </If>
      <Each of={order()}>{(agent) => <AgentSection agent={agent()} />}</Each>
    </>
  );
}


/** Gives a favorite's row an id apart from its agent's row. */
const favoritePrefix = "favorite\n";
const keyOfRow = (id: string) => (id.startsWith(favoritePrefix) ? id.slice(favoritePrefix.length) : id);
const olderRow = "\nolder";
const lockedReason = "Start a new session to switch agents";

type Tab = Agent | "favorites";

/** The browser's rail: favorites (when any), then each agent. A terminal draws no marks: it names them. */
function AgentRail(props: { tab: Tab; searching: boolean; locked: (agent: Agent) => boolean; onPick: (tab: Tab) => void }) {
  const tabs = (): Tab[] => [...(favorites().length ? (["favorites"] as const) : []), ...agentIds];
  return (
    <ToggleGroup axis="vertical" class={`gap-1 border-r-(length:--hairline) border-border bg-muted/40 py-2 ${cells ? "items-stretch px-1" : "w-12 items-center"}`}>
      <Each of={tabs()} key={(each) => each}>
        {(each) => {
          const look = (): { label: string; icon: string; disabled: boolean } => {
            const at = each();
            return at === "favorites" ? { label: "Favorites", icon: Star, disabled: false } : { label: agents[at].label, icon: agentIcons[at], disabled: props.locked(at) };
          };
          return (
            <View tooltip={<Tip label={look().disabled ? lockedReason : look().label} />}>
              <Toggle
                pressed={props.tab === each() && !props.searching}
                disabled={look().disabled}
                onChange={() => props.onPick(each())}
                accessibilityLabel={look().disabled ? `${look().label}: ${lockedReason}` : look().label}
                class={`min-h-8 min-w-8 items-center justify-center rounded-(--radius-control) text-muted-foreground ${hover("hover:bg-hover")} focus-visible:bg-hover ${press.fill()} ${press.give} aria-pressed:bg-selected aria-pressed:text-foreground disabled:opacity-40 ${cells ? "px-1" : ""}`}
              >
                <If when={cells} else={<Icon icon={look().icon} size={iconSize.control} />}>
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

/** A pointer's or keyboard's model picker: the rail beside the searchable list. See the top of the file. */
export function ModelBrowser(props: {
  catalog: ModelCatalog;
  agent: Agent;
  chosen?: string;
  lockedAgent?: Agent;
  agentIssues?: AgentIssues;
  onChange: (agent: Agent, model: string) => void;
  onClose: () => void;
}) {
  const chosenModel = () => props.catalog[props.agent].find((model) => model.id === props.chosen);
  const tab = signal<Tab>(props.agent);
  const query = signal("");
  const searching = () => query().trim() !== "";
  const older = signal(Boolean(chosenModel()?.legacy));
  let command: CommandRef | undefined;
  const locked = (agent: Agent) => Boolean(props.lockedAgent && props.lockedAgent !== agent);
  const byKey = () => byKeyOf(props.catalog);
  // The keyboard's way to the star: Mod+D (a bookmark's chord) stars or unstars the highlighted model.
  const highlighted = signal<string | null>(null);
  const favoriteKey = "mod+d";
  effect(() =>
    keymap.bind(favoriteKey, () => {
      const id = untracked(highlighted);
      if (id && id !== olderRow && byKey().has(keyOfRow(id))) toggleFavorite(keyOfRow(id));
    }, { when: "always", overFocused: true }),
  );
  const item = (agent: Agent, model: CatalogModel, group?: string) => ({
    id: keyOf(agent, model.id),
    label: model.label,
    keywords: [model.id, agents[agent].label],
    group,
    checked: agent === props.agent && model.id === props.chosen,
    disabled: locked(agent),
  });
  const olderToggle = (count: number) => ({ id: olderRow, label: older() ? "Hide older models" : `Older models (${count})`, keywords: [], checked: false, disabled: false });
  const favoriteItems = () =>
    favorites().flatMap((key) => {
      const found = byKey().get(key);
      return found ? [{ ...item(found.agent, found.model), id: favoritePrefix + key }] : [];
    });
  const issue = () => {
    const at = tab();
    const text = !searching() && at !== "favorites" ? props.agentIssues?.issues[at] : undefined;
    return text && at !== "favorites" ? { agent: at, text } : undefined;
  };
  const items = () => {
    const at = tab();
    // A search covers every agent, the tab's (else the session's) first.
    if (searching()) {
      const first = at === "favorites" ? props.agent : at;
      return [first, ...agentIds.filter((agent) => agent !== first)].flatMap((agent) => props.catalog[agent].map((model) => item(agent, model, agents[agent].label)));
    }
    if (issue()) return [];
    if (at === "favorites") return favoriteItems();
    const current = props.catalog[at].filter((model) => !model.legacy).map((model) => item(at, model));
    const legacy = props.catalog[at].filter((model) => model.legacy);
    return legacy.length ? [...current, olderToggle(legacy.length), ...(older() ? legacy.map((model) => item(at, model)) : [])] : current;
  };
  // A row names its agent where the list mixes them: favorites and a search.
  const mixed = () => searching() || tab() === "favorites";
  const placeholder = () => {
    const at = tab();
    return at === "favorites" ? "Search models" : `Search ${agents[at].label} models`;
  };
  const pick = (next: Tab) => {
    tab.set(next);
    older.set(false);
    query.set("");
    command?.focus();
  };
  return (
    <View class="flex-1 flex-row">
      <AgentRail tab={tab()} searching={searching()} locked={locked} onPick={pick} />
      <Command
        ref={(ref) => (command = ref)}
        items={items()}
        query={query()}
        onQueryChange={(event) => query.set(event.query)}
        onHighlightChange={(event) => highlighted.set(event.highlighted)}
        onSelect={({ id }) => {
          if (id === olderRow) return older.update((shown) => !shown);
          const found = byKey().get(keyOfRow(id));
          if (found && !locked(found.agent)) props.onChange(found.agent, found.model.id);
        }}
        onCancel={props.onClose}
        autoFocus
        placeholder={placeholder()}
        accessibilityLabel="Models"
        searchAccessibilityLabel="Search models"
        separator={false}
        class="min-w-0 flex-1"
        searchPrefix={<Icon icon={Search} size={iconSize.inline} class="text-muted-foreground" />}
        searchBarClass="flex-row items-center gap-2 border-b-(length:--hairline) border-border px-3"
        searchClass="min-h-10 flex-1 text-sm text-foreground"
        listClass="flex-1 p-1"
        itemClass="group min-h-8 justify-center rounded-(--radius-control) px-2 checked:bg-selected focus:bg-accent disabled:opacity-40"
        groupClass="px-2 pt-2 pb-1"
        renderGroup={(group) => <Text class="text-xs font-medium text-muted-foreground">{group.heading}</Text>}
        footer={
          <If when={props.lockedAgent && searching()}>
            <Text class="border-t-(length:--hairline) border-border px-3 py-2 text-xs text-muted-foreground">{lockedReason}</Text>
          </If>
        }
        empty={
          <If when={issue()} else={<Text class="px-3 py-6 text-center text-sm text-muted-foreground">{searching() ? "No models match" : tab() === "favorites" ? "No favorites yet" : "No models listed"}</Text>}>
            {(shown) => <AgentIssue agent={shown().agent} text={shown().text} onCheckAgain={() => props.agentIssues?.onCheckAgain()} />}
          </If>
        }
        renderItem={(entry) => {
          if (entry.id === olderRow)
            return (
              <View class="w-full flex-row items-center gap-2">
                <Glyph icon={older() ? ChevronDown : ChevronRight} role="inline" class="text-muted-foreground" />
                <Text class="text-sm text-muted-foreground">{entry.label}</Text>
              </View>
            );
          const key = keyOfRow(entry.id);
          const favorite = () => favorites().includes(key);
          return (
            <View class="w-full min-w-0 flex-row items-center gap-2">
              <If when={mixed()}>
                <Icon icon={agentIcons[byKey().get(key)?.agent ?? props.agent]} size={iconSize.inline} class="text-muted-foreground" />
              </If>
              <Text class="min-w-0 shrink text-sm text-popover-foreground line-clamp-1 group-checked:font-medium">{entry.label}</Text>
              <View class="flex-1" />
              <Button
                accessibilityLabel={favorite() ? `Remove ${entry.label} from favorites` : `Add ${entry.label} to favorites`}
                tooltip={<Tip label={favorite() ? "Remove from favorites" : "Add to favorites"} shortcut={favoriteKey} />}
                accessibilityState={{ pressed: favorite() }}
                disabled={entry.disabled}
                onPress={() => toggleFavorite(key)}
                // Input: a pointer reveals the star on the row's hover or focus; a finger always sees it, so it is never an
                // invisible target. A favorite (pressed) shows either way: `aria-pressed:` outranks the hidden rest.
                class={`size-6 items-center justify-center rounded-(--radius-control) ${hover("hover:bg-hover opacity-0 group-focus:opacity-100 group-hover:opacity-100")} ${press.fill()} ${press.give} aria-pressed:opacity-100`}
              >
                <Icon icon={Star} size={iconSize.mark} class={favorite() ? "text-warn" : "text-muted-foreground"} />
              </Button>
            </View>
          );
        }}
      />
    </View>
  );
}
