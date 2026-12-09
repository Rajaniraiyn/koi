// On either surface, the model list shows one harness at a time. Desktop search can also look across harnesses.
import { computed, effect, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { Button, Command, type CommandRef, Toggle, ToggleGroup } from "nsh/base";
import { ChevronDown, ChevronRight, Search, Star } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { type Agent, agentIds, agents } from "../host";
import { harnessIcon } from "../ui/harness-icon";
import { cells } from "../lib/traits";
import { feedback } from "../ui/feedback";
import { openSettings } from "../app/nav";
import { SearchField } from "../ui/input";
import { ChoiceRow, ChoiceSection, QuietRow } from "../ui/picker";
import { Tip } from "../ui/button";
import { Glyph, Icon } from "../ui/glyph";
import { controlHeight, iconSize } from "../ui/scale";
import { focusRing, hover, press } from "../ui/states";
import { type } from "../ui/type";
import { type AgentIssues, byKeyOf, type CatalogModel, favorites, keyOf, type ModelCatalog, type LoadModels, toggleFavorite } from "./models";

type Entry = { agent: Agent; model: CatalogModel };

function mediaOf(model: CatalogModel | undefined) {
  const inputs = model?.inputModalities;
  if (!inputs) return;
  return [inputs.includes("image") && "Images", inputs.includes("audio") && "Audio"].filter(Boolean).join(" · ") || undefined;
}

const sessionMedia = (models: CatalogModel[] | undefined) => mediaOf(models?.find((model) => model.inputModalityScope === "session"));
const modelMedia = (model: CatalogModel | undefined) => model?.inputModalityScope === "session" ? undefined : mediaOf(model);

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
  loadModels?: LoadModels;
  onBrowse?: (agent: Agent) => void;
  onChange: (agent: Agent, model: string) => void;
}) {
  const tab = signal(props.agent);
  const older = signal(false);
  const filter = signal("");
  const limit = signal(30);
  const locked = (agent: Agent) => Boolean(props.lockedAgent && props.lockedAgent !== agent);
  const unavailable = (agent: Agent) => locked(agent) || Boolean(props.agentIssues?.issues[agent]);
  const pick = (agent: Agent) => {
    tab.set(agent);
    props.onBrowse?.(agent);
    older.set(false);
    filter.set("");
    limit.set(30);
    props.loadModels?.([agent], true);
  };
  effect(() => {
    const favorite = favoriteAgents();
    untracked(() => props.loadModels?.(favorite, true));
  });
  const shown = (agent: Agent) => {
    const search = filter().trim().toLowerCase();
    return (props.catalog[agent] ?? []).filter((model) => search ? `${model.label} ${model.id} ${model.group ?? ""}`.toLowerCase().includes(search) : !model.legacy || older() || model.id === props.chosen);
  };
  const favorite = (): Entry[] => {
    const byKey = byKeyOf(props.catalog);
    return favorites().flatMap((key) => byKey.get(key) ?? []);
  };

  // A finger favorites a model by long pressing its row, with a haptic; the Favorites section shows what it did.
  const Row = (row: { entry: Entry; detail?: string }) => {
    const key = keyOf(row.entry.agent, row.entry.model.id);
    const detail = () => props.agentIssues?.issues[row.entry.agent] ||
      [row.entry.model.group, modelMedia(row.entry.model), row.detail ?? row.entry.model.description].filter(Boolean).join(" · ") || undefined;
    return (
      <ChoiceRow
        choice={{ id: key, label: row.entry.model.label, detail: detail(), disabled: unavailable(row.entry.agent) }}
        checked={row.entry.agent === props.agent && row.entry.model.id === props.chosen}
        onPress={() => !unavailable(row.entry.agent) && props.onChange(row.entry.agent, row.entry.model.id)}
        onLongPress={() => (toggleFavorite(key), feedback.longPressed())}
      />
    );
  };

  const issue = () => props.agentIssues?.issues[tab()];
  const listing = () => props.catalog[tab()];
  const legacy = () => listing()?.some((model) => model.legacy);
  return (
    <>
      <AgentRail first={props.agent} tab={tab()} searching={false} locked={locked} onPick={(value) => { if (value !== "favorites") pick(value); }} horizontal />
      <If when={props.lockedAgent}>
        <Text class="px-3 pb-1 text-xs text-muted-foreground">{lockedReason}</Text>
      </If>
      <If when={favorite().length && !filter()}>
        <ChoiceSection label="Favorites">
          <Each of={favorite()} key={(entry) => keyOf(entry.agent, entry.model.id)}>
            {(entry) => <Row entry={entry()} detail={agents[entry().agent].label} />}
          </Each>
        </ChoiceSection>
      </If>
      <ChoiceSection label={agents[tab()].label} icon={harnessIcon(tab())}>
        <If when={issue()} else={
          <>
            <If when={sessionMedia(listing())}>
              {(media) => <Text class="px-3 pb-1 text-xs text-muted-foreground">{`Harness input · ${media()}`}</Text>}
            </If>
            <If when={(listing()?.length ?? 0) > 12}>
              <SearchField value={filter()} onChange={(value) => { filter.set(value); limit.set(30); }} placeholder="Search models" />
            </If>
            <Each of={shown(tab()).slice(0, limit())} key={(model) => model.id}>
              {(model) => <Row entry={{ agent: tab(), model: model() }} />}
            </Each>
            <If when={shown(tab()).length > limit()}>
              <QuietRow label="Show more models" onPress={() => limit.update((count) => count + 30)} />
            </If>
            <If when={legacy() && !filter()}>
              <QuietRow label={`${older() ? "Hide older" : "Older"} ${agents[tab()].label} models`} onPress={() => older.update((value) => !value)} />
            </If>
            <If when={!shown(tab()).length}>
              <Text class={`px-3 pb-1 ${type.body} text-muted-foreground`}>{!listing() && props.loadModels ? "Loading models…" : filter() ? "No models match" : "No models listed"}</Text>
            </If>
          </>
        }>
          {() => <AgentIssue agent={tab()} text={issue() ?? ""} onCheckAgain={() => props.agentIssues?.onCheckAgain(tab())} />}
        </If>
      </ChoiceSection>
    </>
  );
}

const favoriteAgents = () => agentIds.filter((agent) => favorites().some((key) => key.startsWith(`${agent}\n`)));

/** Gives a favorite's row an id apart from its agent's row. */
const favoritePrefix = "favorite\n";
const keyOfRow = (id: string) => (id.startsWith(favoritePrefix) ? id.slice(favoritePrefix.length) : id);
const olderRow = "\nolder";
const lockedReason = "Wait for the current turn to finish";

type Tab = Agent | "favorites";

function AgentRail(props: { first: Agent; tab: Tab; searching: boolean; locked: (agent: Agent) => boolean; onPick: (tab: Tab) => void; horizontal?: boolean }) {
  const tabs = (): Tab[] => [
    ...(!props.horizontal && favorites().length ? (["favorites"] as const) : []),
    props.first,
    ...agentIds.filter((agent) => agent !== props.first),
  ];
  return (
    <Scroll accessibilityLabel="Model harnesses" horizontal={props.horizontal} class={props.horizontal ? "shrink-0" : "w-32 shrink-0 border-r-(length:--hairline) border-border bg-muted/40"}>
      <ToggleGroup axis={props.horizontal ? "horizontal" : "vertical"} class={`gap-1 p-1 ${props.horizontal ? "flex-row" : "items-stretch"}`}>
        <Each of={tabs()} key={(each) => each}>
          {(each) => {
            const look = (): { label: string; icon: string; disabled: boolean } => {
              const at = each();
              return at === "favorites" ? { label: "Favorites", icon: Star, disabled: false } : { label: agents[at].label, icon: harnessIcon(at), disabled: props.locked(at) };
            };
            return (
              <View tooltip={<Tip label={look().disabled ? lockedReason : look().label} />}>
                <Toggle
                  pressed={props.tab === each() && !props.searching}
                  disabled={look().disabled}
                  onChange={() => props.onPick(each())}
                  accessibilityLabel={look().disabled ? `${look().label}: ${lockedReason}` : look().label}
                  class={`min-h-8 min-w-8 flex-row items-center gap-1.5 rounded-(--radius-control) px-1.5 text-muted-foreground ${hover("hover:bg-hover")} focus-visible:bg-hover ${press.fill()} ${press.give} aria-pressed:bg-selected aria-pressed:text-foreground disabled:opacity-40 ${cells ? "px-1" : ""}`}
                >
                  <If when={!cells}><Icon icon={look().icon} size={iconSize.inline} /></If>
                  <Text class="line-clamp-1 shrink text-sm text-muted-foreground">{look().label}</Text>
                </Toggle>
              </View>
            );
          }}
        </Each>
      </ToggleGroup>
    </Scroll>
  );
}

/** A pointer's or keyboard's model picker: the rail beside the searchable list. See the top of the file. */
export function ModelBrowser(props: {
  catalog: ModelCatalog;
  agent: Agent;
  chosen?: string;
  lockedAgent?: Agent;
  agentIssues?: AgentIssues;
  loadModels?: LoadModels;
  modelControls?: JSX.Element;
  onChange: (agent: Agent, model: string) => void;
  onClose: () => void;
}) {
  const chosenModel = () => props.catalog[props.agent]?.find((model) => model.id === props.chosen);
  const tab = signal<Tab>(props.agent);
  const query = signal("");
  const searching = computed(() => query().trim() !== "");
  const searchingCatalogs = () => agentIds.filter((agent) => !locked(agent)).some((agent) => !props.catalog[agent]);
  /** The agent whose tab is open; none on favorites. */
  const agentTab = () => {
    const at = tab();
    return at === "favorites" ? undefined : at;
  };
  /** Whether a catalog the list shows has not come in yet. */
  const waiting = () => {
    if (!props.loadModels) return false;
    if (searching()) return searchingCatalogs();
    const agent = agentTab();
    return agent ? !props.catalog[agent] : favoriteAgents().some((each) => !props.catalog[each]);
  };
  effect(() => {
    if (searching()) untracked(() => props.loadModels?.(agentIds.filter((agent) => !locked(agent)), true));
  });
  const older = signal(Boolean(chosenModel()?.legacy));
  let command: CommandRef | undefined;
  const locked = (agent: Agent) => Boolean(props.lockedAgent && props.lockedAgent !== agent);
  const unavailable = (agent: Agent) => locked(agent) || Boolean(props.agentIssues?.issues[agent]);
  const byKey = computed(() => byKeyOf(props.catalog));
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
    keywords: [model.id, agents[agent].label, model.group ?? ""],
    group: group ?? model.group,
    checked: agent === props.agent && model.id === props.chosen,
    disabled: unavailable(agent),
  });
  const olderToggle = (count: number) => ({ id: olderRow, label: older() ? "Hide older models" : `Older models (${count})`, keywords: [], checked: false, disabled: false });
  const favoriteItems = () =>
    favorites().flatMap((key) => {
      const found = byKey().get(key);
      return found ? [{ ...item(found.agent, found.model), id: favoritePrefix + key }] : [];
    });
  const issue = () => {
    const agent = agentTab();
    const text = !searching() && agent ? props.agentIssues?.issues[agent] : undefined;
    return agent && text ? { agent, text } : undefined;
  };
  const items = computed(() => {
    const at = tab();
    // A search covers every agent, the tab's (else the session's) first.
    if (searching()) {
      const first = at === "favorites" ? props.agent : at;
      return [first, ...agentIds.filter((agent) => agent !== first)].flatMap((agent) => (props.catalog[agent] ?? []).map((model) => item(agent, model, agents[agent].label)));
    }
    if (issue()) return [];
    if (at === "favorites") return favoriteItems();
    const current = (props.catalog[at] ?? []).filter((model) => !model.legacy).map((model) => item(at, model));
    const legacy = (props.catalog[at] ?? []).filter((model) => model.legacy);
    return legacy.length ? [...current, olderToggle(legacy.length), ...(older() ? legacy.map((model) => item(at, model)) : [])] : current;
  });
  // A row names its agent where the list mixes them: favorites and a search.
  const mixed = () => searching() || tab() === "favorites";
  const placeholder = () => {
    const agent = agentTab();
    return agent ? `Search ${agents[agent].label} models` : "Search models";
  };
  /** What an empty list says. */
  const emptyNote = () => {
    if (waiting()) return "Loading models…";
    if (searching()) return "No models match";
    return agentTab() ? "No models listed" : "No favorites yet";
  };
  const pick = (next: Tab) => {
    tab.set(next);
    if (next === "favorites") props.loadModels?.(favoriteAgents(), true);
    else props.loadModels?.([next], true);
    older.set(false);
    query.set("");
    command?.focus();
  };
  return (
    <View class="flex-1 flex-row">
      <AgentRail first={props.agent} tab={tab()} searching={searching()} locked={locked} onPick={pick} />
      <Command
        ref={(ref) => (command = ref)}
        items={items()}
        query={query()}
        onQueryChange={(event) => query.set(event.query)}
        onHighlightChange={(event) => highlighted.set(event.highlighted)}
        onSelect={({ id }) => {
          if (id === olderRow) return older.update((shown) => !shown);
          const found = byKey().get(keyOfRow(id));
          if (found && !unavailable(found.agent)) props.onChange(found.agent, found.model.id);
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
          <>
            <If when={props.lockedAgent}>
              <Text class="border-t-(length:--hairline) border-border px-3 py-2 text-xs text-muted-foreground">{lockedReason}</Text>
            </If>
            <If when={searching() || issue() ? undefined : agentTab()}>
              {(agent) => (
                <If when={sessionMedia(props.catalog[agent()])}>
                  {(media) => <Text class="border-t-(length:--hairline) border-border px-3 py-2 text-xs text-muted-foreground">Harness input · {media()}</Text>}
                </If>
              )}
            </If>
            <If when={tab() === props.agent && !searching() && !issue()}>
              {() => props.modelControls}
            </If>
          </>
        }
        empty={
          <If when={issue()} else={<Text class="px-3 py-6 text-center text-sm text-muted-foreground">{emptyNote()}</Text>}>
            {(shown) => <AgentIssue agent={shown().agent} text={shown().text} onCheckAgain={() => props.agentIssues?.onCheckAgain(shown().agent)} />}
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
          const issueForRow = () => {
            const agent = byKey().get(key)?.agent;
            return agent && props.agentIssues?.issues[agent];
          };
          return (
            <View class="w-full min-w-0 flex-row items-center gap-2">
              <If when={mixed()}>
                <Icon icon={harnessIcon(byKey().get(key)?.agent ?? props.agent)} size={iconSize.inline} class="text-muted-foreground" />
              </If>
              <View class="min-w-0 shrink py-1">
                <Text class="text-sm text-popover-foreground line-clamp-1 group-checked:font-medium">{entry.label}</Text>
                <If when={issueForRow() ?? (mixed() ? byKey().get(key)?.model.group : undefined)}>
                  {(detail) => <Text class="text-xs text-muted-foreground line-clamp-1">{detail()}</Text>}
                </If>
              </View>
              <View class="flex-1" />
              <If when={!issueForRow() ? modelMedia(byKey().get(key)?.model) : undefined}>
                {(media) => <Text class="shrink text-xs text-muted-foreground">{media()}</Text>}
              </If>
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
