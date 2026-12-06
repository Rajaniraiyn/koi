// The composer's model picker, as T3 Code's: the trigger shows the agent's mark
// and the model's name; what it opens is `ModelList`. Mod+Shift+M opens it. How
// it opens is the platform's: a popover with the list's rail where there is
// room for it (the desktops, the web, the terminal), the system's menu (UIMenu)
// on iOS, a section per agent; a bottom sheet of the same list on Android, whose
// system menu has no sections' titles to group by. Once a session has started it
// keeps its agent: the other agent's tab and models are disabled.
import { signal, Text, View } from "nsh";
import { Button, MenuButton, type MenuButtonItem, Popover, Sheet } from "nsh/base";
import { agentIds, agents, type Agent } from "../host";
import { focusComposer } from "../app/focus";
import { agentIcons } from "../ui/brand-icons";
import { appKey } from "../ui/app-keys";
import { Tip } from "../ui/icon-button";
import { MenuTrigger, menuKind } from "../ui/menu";
import { iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { ios } from "../lib/platform";
import { favoriteRow, favoritesLabel, keyOfRow, legacyRow, ModelList } from "./model-list";
import { type AgentIssues, byKeyOf, type CatalogModel, defaultModelOf, favorites, keyOf, type ModelCatalog } from "./models";

/** @deprecated phase 2: import from ./models */
export { agentHealth, type AgentIssues, catalogOf, type CatalogModel, defaultModelOf, healthIssue, type ModelCatalog, modelCatalog } from "./models";

const presentation = menuKind !== "touch" ? "popover" : ios ? "menu" : "sheet";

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

/** The models as iOS's system menu takes them: favorites first, then a section per agent, its older models in a submenu; the chosen one checked. */
function systemMenu(catalog: ModelCatalog, agent: Agent, chosen: string | undefined, locked: (agent: Agent) => boolean): MenuButtonItem[] {
  const row = (each: Agent, model: CatalogModel, id = keyOf(each, model.id)): MenuButtonItem => ({ id, label: model.label, checked: each === agent && model.id === chosen, disabled: locked(each) });
  const byKey = byKeyOf(catalog);
  const favorite = favorites().flatMap((key) => {
    const found = byKey.get(key);
    return found ? [row(found.agent, found.model, favoriteRow(key))] : [];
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

export function ModelPicker(props: ModelPickerProps) {
  const open = signal(false);
  const chosenId = () => props.model ?? defaultModelOf(props.catalog?.[props.agent]);
  const chosen = () => props.catalog?.[props.agent].find((model) => model.id === chosenId());
  const locked = (agent: Agent) => Boolean(props.lockedAgent && props.lockedAgent !== agent);
  const change = (agent: Agent, model: string) => (open.set(false), props.onChange(agent, model));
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
  const list = (catalog: ModelCatalog, grouped?: boolean) => (
    <ModelList catalog={catalog} agent={props.agent} chosen={chosenId()} lockedAgent={props.lockedAgent} grouped={grouped} agentIssues={props.agentIssues} onChange={change} onClose={() => open.set(false)} />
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
            onSelect={({ id }) => {
              const found = byKeyOf(catalog()).get(keyOfRow(id));
              if (found && !locked(found.agent)) change(found.agent, found.model.id);
            }}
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
              {list(catalog(), true)}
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
            {list(catalog())}
          </Popover>
        )
      }
    </If>
  );
}
