// The workspace's main pane as nsh's `DockArea`: the conversation in the center, panels in a right and a bottom dock,
// tabs draggable between groups. The area owns resizing, zoom and keeping content alive; this file is its look and
// knows no kind of panel (`kinds.tsx`). Groups are islands or flush as Appearance says, and the groups along the
// window's top carry the one title bar row. Below 600 points (and always on phones) the area is compact: the right
// dock a drawer over the conversation, the bottom one a sheet.
import { cleanup, effect, signal, Text, token, untracked, View } from "nsh";
import { Button, DockArea, type DockAreaLayout, type DockAreaRef, type DockTab } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Icon } from "nsh-icon";
import { Maximize2, MessageSquare, Minimize2, PanelBottom, PanelBottomClose, PanelRight, PanelRightClose, Plus, X } from "nsh-icon-lucide";
import type { Host } from "../host";
import { ios, island, phone, pointer, terminal } from "../lib/platform";
import { Glyph } from "../ui/glyph";
import { iconSize, small } from "../ui/scale";
import { insetPanes, paneClass, paneTop, TitleBar } from "../ui/title-bar";
import {
  closePanelIn,
  conversationKey,
  type DockControls,
  dockControls,
  newPanelId,
  openBeside,
  panelActions,
  panelsIn,
  panelTitle,
  requested,
  setPanelsIn,
  showSession,
  type Side,
  toggleIn,
} from "./index";
import { iconOf, kindNameOf, PanelContent, titleOf } from "./kinds";
import { groupOf, groupsIn, keysIn, regionIn, regionOf, topGroupsIn } from "./layout";
import { gripClass } from "./parts";
import { adoptIds } from "./workarounds";
import { keys } from "../app/keys";
import { focusRing } from "../ui/states";
import { IconButton, Tip } from "../ui/button";

function Tab(props: { title: string; icon: string; active: boolean; closable: boolean; lined: boolean; onClose: () => void }) {
  const close = (place: string) => (
    <Button
      onPress={props.onClose}
      accessibilityLabel={`Close ${props.title}`}
      tooltip={<Tip label="Close tab" />}
      hitSlop={4}
      class={`items-center justify-center rounded-sm hover:bg-hover active:bg-selected ${focusRing} ${place}`}
    >
      <Glyph icon={X} size={iconSize.tiny} class="text-muted-foreground hover:text-foreground" />
    </Button>
  );
  return (
    // On a phone the hairline runs under every tab, so a bar with no tab drawn has none (elsewhere the bar draws it).
    <View class={`flex-1 justify-center px-0.5 py-1 ${props.lined ? "border-b border-line" : ""}`}>
      <View
        class={`${small} flex-row items-center gap-1.5 rounded-(--radius-control) pr-2.5 pl-2 transition-colors ${props.active ? "bg-selected" : "group-hover:bg-hover"}`}
      >
        <If when={!terminal}>
          <View class="size-(--icon-sm) items-center justify-center">
            <Icon
              icon={props.icon}
              size={iconSize.small}
              class={`${props.active ? "text-foreground" : "text-muted-foreground"} ${pointer && props.closable ? "group-hover:opacity-0" : ""}`}
            />
            <If when={pointer && props.closable}>{close("absolute -inset-0.5 opacity-0 group-hover:opacity-100")}</If>
          </View>
        </If>
        <Text class={`line-clamp-1 max-w-48 text-xs font-medium ${props.active ? "text-foreground" : "text-muted-foreground group-hover:text-foreground"}`}>{props.title}</Text>
        <If when={!pointer && props.closable && props.active}>{close("-mr-1 size-5")}</If>
      </View>
    </View>
  );
}

const DragPreview = (props: { title: string; icon: string }) => (
  <View class="flex-row items-center gap-1.5 rounded-(--radius-control) border border-border bg-popover px-2.5 py-1.5 shadow-lg">
    <Icon icon={props.icon} size={iconSize.small} class="text-muted-foreground" />
    <Text class="text-xs font-medium text-popover-foreground">{props.title}</Text>
  </View>
);

function CompactHeader(props: { title: string; onClose: () => void }) {
  return (
    <View class="min-h-(--control-touch) flex-row items-center border-b border-line pr-1 pl-4">
      <Text class="flex-1 text-base font-semibold text-foreground">{props.title}</Text>
      <If when={ios} else={<IconButton icon={X} label="Close" onPress={props.onClose} />}>
        <Button accessibilityLabel="Done" onPress={props.onClose} class={`h-(--control-touch) justify-center rounded-(--radius-control) px-3 active:opacity-60 ${focusRing}`}>
          <Text class="text-base font-semibold text-primary">Done</Text>
        </Button>
      </If>
    </View>
  );
}

/** nsh's width below which the area presents itself compactly. */
const compactWidth = 600;

/**
 * A workspace's main pane: `conversation` in the center, the workspace's panels docked around it. While mounted it is
 * the dock on screen (`dockControls`). Host and workspace are fixed for its life.
 *
 * `title` names the conversation's tab; alone in its group, `header` takes the tab's place. `actions` go in its
 * group's bar; `leading` is the window's controls at the title bar's start.
 */
export function PanelDock(props: {
  host: Host;
  workspace: string;
  session?: string;
  title: string;
  header: () => JSX.Element;
  actions?: () => JSX.Element;
  leading?: () => JSX.Element;
  conversation: () => JSX.Element;
}) {
  const state = () => panelsIn(props.host, props.workspace);
  const layout = () => state().layout;
  const setLayout = (next: DockAreaLayout) => setPanelsIn(props.host, props.workspace, { ...untracked(state), layout: next });
  effect(() => {
    const session = props.session;
    untracked(() => showSession(props.host, props.workspace, session));
  });

  let area: DockAreaRef | undefined;
  const adopt = () => {
    const shown = untracked(layout);
    adoptIds(area, shown, (own) => untracked(layout) === shown && setLayout(own));
  };
  effect(() => {
    layout();
    untracked(adopt);
  });

  const width = signal(Number.POSITIVE_INFINITY);
  const compact = () => phone || width() < compactWidth;
  // Compact drawers and sheets shown (`onDockOpenChange`); the full presentation reads the layout.
  const presented = signal<Partial<Record<Side, boolean>>>({});
  const open = (side: Side | "left") => {
    const dock = layout()[side];
    return !!dock && dock.open !== false && keysIn(dock.layout).length > 0;
  };
  const shown = (side: Side) => (compact() ? (presented()[side] ?? false) : open(side));
  const dockOf = (key: string): Side | undefined => {
    const region = regionOf(layout(), key);
    return region === "right" || region === "bottom" ? region : undefined;
  };

  const controls: DockControls = { host: props.host, workspace: props.workspace, shown, toggle: (side) => area?.toggleDock(side) };
  dockControls.set(controls);
  cleanup(() => untracked(dockControls) === controls && dockControls.set(undefined));

  // A requested panel is in the layout already; compactly the area shows a dock only when asked, after the new layout.
  let handled = untracked(requested)?.seq ?? 0;
  effect(() => {
    const request = requested();
    if (!request || request.seq <= handled || request.host !== props.host || request.workspace !== props.workspace) return;
    handled = request.seq;
    queueMicrotask(() =>
      untracked(() => {
        const side = dockOf(request.key);
        if (side && compact()) area?.setDockOpen(side, true);
        area?.selectPanel(request.key);
      }),
    );
  });

  const panelOf = (key: string) => state().panels[key];
  const title = (key: string) => {
    if (key === conversationKey) return props.title;
    const panel = panelOf(key);
    return panelTitle(props.host, props.workspace, key) ?? (panel ? titleOf(panel) : "");
  };
  const icon = (key: string) => {
    const panel = panelOf(key);
    return panel ? iconOf(panel) : MessageSquare;
  };
  const alone = (key: string) => key === conversationKey && groupOf(layout(), key)?.panels.length === 1;
  const bare = (key: string) => phone && alone(key);

  const docked = (side: "left" | "right") => (!compact() && open(side) ? regionIn(layout(), side) : undefined);
  const row = () => {
    const [left, center, right] = [topGroupsIn(docked("left")), topGroupsIn(layout().center), topGroupsIn(docked("right"))];
    return { all: [...left, ...center, ...right], first: left[0] ?? center[0], last: right.at(-1) ?? center.at(-1) };
  };
  const inRow = (tab: DockTab) => !phone && (tab.zoomed || (compact() ? dockOf(tab.panel) === undefined : row().all.some((group) => group.panels.includes(tab.panel))));
  const first = (tab: DockTab) => inRow(tab) && (tab.zoomed || compact() || !!row().first?.panels.includes(tab.panel));
  const last = (tab: DockTab) => inRow(tab) && (tab.zoomed || compact() || !!row().last?.panels.includes(tab.panel));
  const several = () =>
    groupsIn(layout().center).length + groupsIn(docked("left")).length + groupsIn(docked("right")).length + (shown("bottom") ? groupsIn(regionIn(layout(), "bottom")).length : 0) > 1;

  const close = (key: string) => {
    const side = dockOf(key);
    closePanelIn(props.host, props.workspace, key);
    if (side && compact() && !keysIn(regionIn(untracked(layout), side)).length) area?.setDockOpen(side, false);
  };
  const closable = (key: string) => key !== conversationKey && !(panelOf(key)?.kind === "launcher" && keysIn(layout().center).join() === key);
  const newTab = (key: string) => openBeside(props.host, props.workspace, key, { kind: "launcher", id: newPanelId() });
  const dockTitle = (side: Side) => {
    const names = new Set(
      keysIn(regionIn(layout(), side)).flatMap((key) => {
        const panel = panelOf(key);
        return panel ? [kindNameOf(panel)] : [];
      }),
    );
    return side === "bottom" && names.size === 1 ? [...names][0] : "Panels";
  };

  const DockToggles = () => (
    <View accessibilityLabel="Panels" role="toolbar" class="flex-row items-center gap-0.5">
      <IconButton
        small
        icon={shown("bottom") ? PanelBottomClose : PanelBottom}
        label={shown("bottom") ? "Hide bottom panel" : "Show bottom panel"}
        shortcut={keys.terminal}
        onPress={() => toggleIn(controls, "bottom")}
        class={shown("bottom") ? "bg-selected" : ""}
      />
      <IconButton
        small
        icon={shown("right") ? PanelRightClose : PanelRight}
        label={shown("right") ? "Hide side panel" : "Show side panel"}
        shortcut={keys.panel}
        onPress={() => toggleIn(controls, "right")}
        class={shown("right") ? "bg-selected" : ""}
      />
    </View>
  );

  const Prefix = (tab: DockTab) => (
    <If when={first(tab) && props.leading}>
      <TitleBar inset={island} fit>
        {props.leading?.()}
      </TitleBar>
    </If>
  );

  // The end of a group's tab bar: New tab, the session's actions, Maximize, and the docks' toggles at the window's top right.
  const Toolbar = (tab: DockTab) => {
    const items = () => (
      <>
        <IconButton small icon={Plus} label="New tab" onPress={() => newTab(tab.panel)} />
        <View class="flex-1" />
        <If when={tab.panel === conversationKey}>{props.actions?.()}</If>
        <If when={!compact() && several()}>
          <IconButton small icon={tab.zoomed ? Minimize2 : Maximize2} label={tab.zoomed ? "Restore" : "Maximize"} onPress={() => area?.toggleZoom(tab.group)} />
        </If>
        <If when={last(tab)}>
          <View class="mx-1 h-4 w-px bg-line" />
          <DockToggles />
        </If>
      </>
    );
    return (
      <If when={inRow(tab)} else={<View class="flex-1 flex-row items-center gap-0.5 self-stretch px-1.5">{items()}</View>}>
        <TitleBar inset={island} class="flex-1">
          {items()}
        </TitleBar>
      </If>
    );
  };

  // Islands: each group a pane, with half the pane inset around it so two are an inset apart.
  const islands = () => insetPanes() && !compact();
  const gap = () => (islands() ? token("pane-inset") / 2 : 0);
  const placed = () =>
    islands()
      ? { marginTop: paneTop() - gap(), marginRight: token("pane-inset") - gap(), marginBottom: token("pane-inset") - gap(), marginLeft: -gap() }
      : insetPanes()
        ? { marginTop: paneTop() }
        : undefined;

  return (
    <View class={`min-h-0 flex-1 ${islands() ? "" : paneClass()}`} style={placed()} onLayout={({ bounds }) => width.set(bounds.size.width)}>
      <DockArea
        ref={(ref) => {
          area = ref;
          adopt();
        }}
        class="flex-1"
        layout={layout()}
        onLayoutChange={({ layout: next }) => setLayout(next)}
        onPanelRemove={({ panel }) => closePanelIn(props.host, props.workspace, panel)}
        onDockOpenChange={({ placement, open }) => placement !== "left" && placement !== "center" && presented.update((was) => ({ ...was, [placement]: open }))}
        compact={phone || undefined}
        panels={[{ id: conversationKey, closable: false }]}
        groupClass={`flex-1 bg-background ${islands() ? "overflow-hidden rounded-(--radius-pane) border border-line shadow-xs" : ""}`}
        groupStyle={{ margin: gap() }}
        // On a phone the tabs draw the line, so the conversation alone has no bar.
        tabBarClass={`flex-row bg-background ${phone ? "" : "border-b border-line"}`}
        tabClass="group self-stretch"
        contentClass="flex-1"
        handleClass={islands() ? "" : "bg-line"}
        handleThumbClass={gripClass}
        handleAccessibilityLabel="Resize the panel"
        dropIndicatorClass="m-1 rounded-(--radius) border border-ring bg-primary/10"
        drawerClass="border-l border-border bg-background shadow-2xl"
        sheetClass="overflow-hidden rounded-t-(--radius-pane) border-t border-border bg-background shadow-2xl"
        backdropClass="bg-scrim"
        renderPanel={(panel) => {
          if (panel.id === conversationKey) return props.conversation();
          const actions = panelActions(props.host, props.workspace, panel.id);
          return (
            <View class="flex-1 bg-background">
              <If when={panelOf(panel.id)}>
                {(shown) => (
                  <PanelContent
                    host={props.host}
                    workspace={props.workspace}
                    session={props.session}
                    panel={shown()}
                    open={actions.open}
                    replace={actions.replace}
                    retitle={actions.retitle}
                  />
                )}
              </If>
            </View>
          );
        }}
        // Each part is one view whatever it shows: the area places a component's root by its first kind.
        renderTab={(tab) => (
          <View class="flex-1">
            <If when={!bare(tab.panel)}>
              <If
                when={alone(tab.panel)}
                else={
                  <Tab
                    title={title(tab.panel)}
                    icon={icon(tab.panel)}
                    active={tab.active}
                    closable={closable(tab.panel)}
                    lined={phone}
                    onClose={() => close(tab.panel)}
                  />
                }
              >
                <View class="flex-1 justify-center pr-2 pl-2.5">{props.header()}</View>
              </If>
            </If>
          </View>
        )}
        renderTabBarPrefix={(tab) => (
          <View class="flex-row self-stretch">
            <If when={!bare(tab.panel)}>{Prefix(tab)}</If>
          </View>
        )}
        renderToolbar={(tab) => (
          <View class="flex-1 flex-row self-stretch">
            <If when={!bare(tab.panel)}>{Toolbar(tab)}</If>
          </View>
        )}
        renderDock={(dock) => (
          <If when={compact() && (dock.placement === "right" || dock.placement === "bottom") ? dock.placement : undefined}>
            {(side) => <CompactHeader title={dockTitle(side())} onClose={() => area?.setDockOpen(side(), false)} />}
          </If>
        )}
        renderDragPreview={(tab) => <DragPreview title={title(tab.panel)} icon={icon(tab.panel)} />}
      />
    </View>
  );
}
