// A workspace's main pane as a dock, as VS Code's workbench and T3 Code's right
// panel: the conversation in the center, the panels (`index.ts`) in a dock at
// the right (VS Code's secondary sidebar) and one at the bottom, each a tab the
// user drags into another group, to a group's edge (a split of its own), into
// the center or into a dock, the conversation and terminals too. nsh's
// `DockArea` owns all of that, the resizing and the zoom, and keeps every
// panel's content alive as it moves; this file is its look.
//
// Each tab group is an island on the window's base, as VS Code's modern UI
// floats its parts (cards with rounded corners and gaps), nested in the window
// as the main pane is: inset or flush and rounded as Appearance says. There is
// one title bar: the groups along the window's top carry its row, their tabs
// in it, as VS Code's unified title bar has the secondary sidebar's. The first
// holds the sidebar's toggle while the sidebar is hidden; the last the docks'
// toggles (as VS Code's layout controls at the window's top right); the
// conversation's group holds the session's actions. Alone in its group the
// conversation's tab is the session's header: its state, title and place.
//
// A tab shows the panel's icon and title (the icon turns into Close under the
// pointer, as T3 Code's); each bar ends with New tab, which opens the launcher
// (T3 Code's grid of what to open), and Maximize. Closing a dock's last tab
// hides the dock; showing it again shows the launcher. Narrower than 600 points
// (a narrow window, a tablet's slide over) the area presents itself for one
// screen, as nsh's compact dock does: the right dock a drawer over the
// conversation and the bottom one a sheet; phones always do, with a header to
// close them, as Android's side sheets and iOS's sheets have.
import { cleanup, effect, platform, signal, Text, token, untracked, View } from "nsh";
import { Button, DockArea, type DockAreaLayout, type DockAreaRef, type DockInfo, type DockNode, type DockTab } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Icon } from "nsh-icon";
import {
  Bot,
  FileDiff,
  FileText,
  FolderTree,
  Globe,
  LayoutGrid,
  ListTodo,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelBottom,
  PanelBottomClose,
  PanelRight,
  PanelRightClose,
  Plus,
  SquareTerminal,
  X,
} from "nsh-icon-lucide";
import { keys } from "../app/command-palette";
import type { Host } from "../host";
import { nameOf, normalize } from "../app/links";
import { focusRing } from "../ui/focus-ring";
import { Glyph } from "../ui/glyph";
import { IconButton, Tip } from "../ui/icon-button";
import { iconSize, small } from "../ui/scale";
import { insetPanes, paneClass, paneTop, TitleBar } from "../ui/title-bar";
import { BrowserPanel } from "./browser";
import { ChangesPanel } from "./changes";
import { FilePanel } from "./file";
import { FilesPanel } from "./files";
import {
  closePanelIn,
  conversationKey,
  dockControls,
  isKind,
  keysIn,
  newPanelId,
  openBeside,
  openPanelIn,
  type Panel,
  keyOf,
  type Placement,
  panelsIn,
  panelTitle,
  replacePanel,
  requested,
  setPanelsIn,
  showSession,
  type Side,
} from "./index";
import { Launcher } from "./launcher";
import { gripClass } from "./parts";
import { PlanPanel } from "./plan";
import { SubagentPanel } from "./subagent";
import { TerminalPanel } from "./terminal";
import { island, phone, terminal, touch } from "../lib/platform";

/** A page's host (`localhost:3000`), or the address as given when it is not a URL. */
const pageName = (url: string) => {
  try {
    return new URL(url).host || url || "New page";
  } catch {
    return url || "New page";
  }
};

/** A panel's own title, from what it shows (a panel's live title, `setPanelTitle`, goes over it). */
function titleOf(panel: Panel | undefined): string {
  switch (panel?.kind) {
    case "file":
      return nameOf(normalize(panel.path));
    case "files":
      return "Files";
    case "changes":
      return panel.turn ? "Turn changes" : "Changes";
    case "browser":
      return pageName(panel.url);
    case "terminal":
      return "Terminal";
    case "subagent":
      return "Subagent";
    case "plan":
      return "Plan";
    case "launcher":
      return "New tab";
    case undefined:
      return "Conversation";
  }
}

/** A panel's icon by its kind; the conversation's a speech bubble. */
function iconOf(panel: Panel | undefined): string {
  switch (panel?.kind) {
    case "file":
      return FileText;
    case "files":
      return FolderTree;
    case "changes":
      return FileDiff;
    case "browser":
      return Globe;
    case "terminal":
      return SquareTerminal;
    case "subagent":
      return Bot;
    case "plan":
      return ListTodo;
    case "launcher":
      return LayoutGrid;
    case undefined:
      return MessageSquare;
  }
}

/** A pointer hovers: the tab's close button waits under it in the icon's place; a finger gets it beside the shown tab's title. */
const hovers = !touch && !terminal;

/**
 * The tab groups along the top of `node`, from the left, by their panels: what carries the title bar's row. (By keys,
 * not ids: a group the app made has none until the area reports it.)
 */
const topsOf = (node: DockNode | null | undefined): string[][] => {
  if (!node) return [];
  if (node.type === "tabs") return [node.panels];
  return node.axis === "horizontal" ? node.children.flatMap(topsOf) : topsOf(node.children[0]);
};

/** The tab groups of `node`. */
const groupsOf = (node: DockNode | null | undefined): number => (!node ? 0 : node.type === "tabs" ? 1 : node.children.reduce((sum, child) => sum + groupsOf(child), 0));

/** What a panel's content gets: where it is, and the panel. */
type Where = { host: Host; workspace: string; session?: string };

/** The panel's content, by its key: the component its kind's owner draws, following the panel as it changes (a file at another line). */
function Content(props: Where & { id: string; onOpen: (panel: Panel) => void }) {
  const panel = () => panelsIn(props.host, props.workspace).panels[props.id];
  /** The panel, while it is of `kind`. */
  const shown = <K extends Panel["kind"]>(kind: K) => {
    const now = panel();
    return isKind(now, kind) ? now : undefined;
  };
  return (
    <View class="flex-1 bg-background">
      <If when={shown("file")}>{(file) => <FilePanel host={props.host} workspace={props.workspace} session={props.session} panel={file()} />}</If>
      <If when={shown("files")}>{(files) => <FilesPanel host={props.host} workspace={props.workspace} session={props.session} panel={files()} />}</If>
      <If when={shown("changes")}>{(changes) => <ChangesPanel host={props.host} workspace={props.workspace} session={props.session} panel={changes()} />}</If>
      <If when={shown("browser")}>{(page) => <BrowserPanel host={props.host} workspace={props.workspace} session={props.session} panel={page()} />}</If>
      <If when={shown("terminal")}>{(shell) => <TerminalPanel host={props.host} workspace={props.workspace} session={props.session} panel={shell()} />}</If>
      <If when={shown("subagent")}>{(run) => <SubagentPanel host={props.host} workspace={props.workspace} session={props.session} panel={run()} />}</If>
      <If when={shown("plan")}>{(plan) => <PlanPanel host={props.host} workspace={props.workspace} session={props.session} panel={plan()} />}</If>
      <If when={shown("launcher")}>
        <Launcher host={props.host} workspace={props.workspace} session={props.session} onOpen={props.onOpen} />
      </If>
    </View>
  );
}

/** A tab: the panel's icon (Close in its place under the pointer) and title; the shown one on the selection's fill. */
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
    // Centered in its bar, however tall the bar's row is; on a phone the hairline runs under every tab and on under the
    // toolbar, so a bar with no tab drawn has none (elsewhere the bar draws it).
    <View class={`flex-1 justify-center px-0.5 py-1 ${props.lined ? "border-b border-line" : ""}`}>
      <View
        class={`${small} flex-row items-center gap-1.5 rounded-(--radius-control) pr-2.5 pl-2 transition-colors ${props.active ? "bg-selected" : "group-hover:bg-hover"}`}
      >
        <If when={!terminal}>
          <View class="size-(--icon-sm) items-center justify-center">
            <Icon
              icon={props.icon}
              size={iconSize.small}
              class={`${props.active ? "text-foreground" : "text-muted-foreground"} ${hovers && props.closable ? "group-hover:opacity-0" : ""}`}
            />
            <If when={hovers && props.closable}>{close("absolute -inset-0.5 opacity-0 group-hover:opacity-100")}</If>
          </View>
        </If>
        <Text class={`line-clamp-1 max-w-48 text-xs font-medium ${props.active ? "text-foreground" : "text-muted-foreground group-hover:text-foreground"}`}>{props.title}</Text>
        <If when={!hovers && props.closable && props.active}>{close("-mr-1 size-5")}</If>
      </View>
    </View>
  );
}

/** What follows the pointer or finger while a tab is dragged: the tab on a raised chip. */
const DragPreview = (props: { title: string; icon: string }) => (
  <View class="flex-row items-center gap-1.5 rounded-(--radius-control) border border-border bg-popover px-2.5 py-1.5 shadow-lg">
    <Icon icon={props.icon} size={iconSize.small} class="text-muted-foreground" />
    <Text class="text-xs font-medium text-popover-foreground">{props.title}</Text>
  </View>
);

/** A dock's header in the compact presentation (a phone's drawer and sheet): what it holds, and closing it. */
function CompactHeader(props: { title: string; onClose: () => void }) {
  return (
    <View class="min-h-(--control-touch) flex-row items-center border-b border-line pr-1 pl-4">
      <Text class="flex-1 text-base font-semibold text-foreground">{props.title}</Text>
      <If when={platform.os === "ios"} else={<IconButton icon={X} label="Close" onPress={props.onClose} />}>
        <Button accessibilityLabel="Done" onPress={props.onClose} class={`h-(--control-touch) justify-center rounded-(--radius-control) px-3 active:opacity-60 ${focusRing}`}>
          <Text class="text-base font-semibold text-primary">Done</Text>
        </Button>
      </If>
    </View>
  );
}

/** The area's own width below which it presents itself compactly (nsh's). */
const compactWidth = 600;

/**
 * A workspace's main pane: `conversation` (the session shown, or the draft) in the center and the workspace's panels
 * docked around it. While it is on screen it is the dock on screen (`dockControls`): the title bar's toggles, the
 * palette's commands and their shortcuts act on it.
 *
 * `title` names the conversation's tab; alone in its group, `header` takes the tab's place (the session's state, title
 * and place). `actions` are the session's, in its group's bar; `leading` the window's own controls at the title bar's
 * start.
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
  const setLayout = (layout: DockAreaLayout) => setPanelsIn(props.host, props.workspace, { ...untracked(state), layout });
  // Another session shown here (or the draft): its own panels close, the plan follows it, the conversation shows.
  effect(() => {
    const session = props.session;
    untracked(() => showSession(props.host, props.workspace, session));
  });

  let area: DockAreaRef | undefined;
  /** The compact presentation: always on a phone, else while the area is narrower than nsh's 600 points. */
  const width = signal(Number.POSITIVE_INFINITY);
  const compact = () => phone || width() < compactWidth;
  /** The compact presentation's drawer or sheet shown (`onDockOpenChange`); the full one reads the layout. */
  const presented = signal<Partial<Record<Side, boolean>>>({});
  const shown = (side: Side) => {
    if (compact()) return presented()[side] ?? false;
    const dock = state().layout[side];
    return !!dock && dock.open !== false && keysIn(dock.layout).length > 0;
  };
  /** The dock holding a panel, if it is in one. */
  const sideOf = (key: string): Side | undefined => (["right", "bottom"] as const).find((side) => keysIn(state().layout[side]?.layout).includes(key));

  const controls = {
    host: props.host,
    workspace: props.workspace,
    shown,
    toggle: (side: Side) => area?.toggleDock(side),
    move: (key: string, to: Placement) => void move(key, to),
  };
  /** A launcher's panel and key, fresh. */
  const launcher = () => {
    const panel: Panel = { kind: "launcher", id: newPanelId() };
    return { panel, key: keyOf(panel) };
  };
  /**
   * Moves a panel into a group at `to`, as a drag does: the area's own move into a group it holds, so the panel's
   * views go with it. A place without a group gets a launcher first, which goes once the panel is there. The center
   * never empties: nsh 0.8.1 leaves a panel moved out of its last group deaf to presses (as the workaround below says
   * of groups made again), so a launcher stays in the panel's place, as an empty dock's does.
   */
  async function move(key: string, to: Placement) {
    const region = () => (to === "center" ? state().layout.center : state().layout[to]?.layout);
    if (keysIn(state().layout.center).length === 1 && keysIn(state().layout.center)[0] === key && to !== "center") {
      openBeside(props.host, props.workspace, key, launcher().panel);
      await area?.layout();
    }
    let beside = keysIn(region()).find((each) => each !== key);
    const made = beside ? undefined : launcher();
    if (made) {
      openPanelIn(props.host, props.workspace, made.panel, to);
      await area?.layout();
      beside = made.key;
    }
    const target = beside;
    if (target === undefined) return;
    const group = await area?.groupOf(target);
    if (group === null || group === undefined) return;
    // A launcher that held the place alone goes once the panel is beside it; one the user opened beside other tabs stays.
    const holder = made?.key ?? (target.startsWith("launcher:") && keysIn(region()).length === 1 ? target : undefined);
    if (holder) holding = { holder, key };
    area?.movePanel(key, { group });
  }
  /** A launcher holding a place until the panel moved there is beside it (`move`), which the area reports in its time. */
  let holding: { holder: string; key: string } | undefined;
  const reported = (layout: DockAreaLayout) => {
    setLayout(layout);
    const held = holding;
    if (!held) return;
    const together = (node: DockNode | null | undefined): boolean =>
      !!node && (node.type === "tabs" ? node.panels.includes(held.holder) && node.panels.includes(held.key) : node.children.some(together));
    if (![layout.center, layout.right?.layout, layout.bottom?.layout].some(together)) return;
    holding = undefined;
    area?.closePanel(held.holder);
  };
  dockControls.set(controls);
  cleanup(() => untracked(dockControls) === controls && dockControls.set(undefined));

  // A panel opened (`openPanelIn`) is in the layout already, shown in its group and its dock open. Compactly the area
  // shows a dock only when asked: it presents the drawer or sheet that holds it, and that group, after the new layout.
  let handled = untracked(requested)?.seq ?? 0;
  effect(() => {
    const request = requested();
    if (!request || request.seq <= handled || request.host !== props.host || request.workspace !== props.workspace) return;
    handled = request.seq;
    queueMicrotask(() =>
      untracked(() => {
        const side = sideOf(request.key);
        if (side && compact()) area?.setDockOpen(side, true);
        area?.selectPanel(request.key);
      }),
    );
  });

  const panelOf = (key: string) => state().panels[key];
  const title = (key: string) => (key === conversationKey ? props.title : (panelTitle(props.host, props.workspace, key) ?? titleOf(panelOf(key))));
  /** The conversation alone in its group, and on a phone, whose page's header says what it is: its bar draws nothing. */
  const bare = (key: string) => phone && key === conversationKey && groupHolding(key)?.panels.length === 1;

  /** The tab group holding `key`, in the layout. */
  const groupHolding = (key: string) => {
    const find = (node: DockNode | null | undefined): Extract<DockNode, { type: "tabs" }> | undefined =>
      !node ? undefined : node.type === "tabs" ? (node.panels.includes(key) ? node : undefined) : node.children.map(find).find(Boolean);
    const layout = state().layout;
    return find(layout.center) ?? find(layout.right?.layout) ?? find(layout.bottom?.layout) ?? find(layout.left?.layout);
  };

  /** The docks shown beside the center in the full presentation: their top groups carry the title bar's row too. */
  const docked = (side: "left" | "right") => {
    const dock = state().layout[side];
    return !compact() && !!dock && dock.open !== false && keysIn(dock.layout).length > 0 ? dock.layout : undefined;
  };
  /** The title bar's row: the groups along the window's top, its first (the window's leading controls) and its last (the docks' toggles). */
  const row = () => {
    const layout = state().layout;
    const center = topsOf(layout.center);
    const left = topsOf(docked("left"));
    const right = topsOf(docked("right"));
    return { all: [...left, ...center, ...right], first: (left[0] ?? center[0]), last: (right.at(-1) ?? center.at(-1)) };
  };
  const inRow = (tab: DockTab) => !phone && (tab.zoomed || (compact() ? sideOf(tab.panel) === undefined : row().all.some((group) => group.includes(tab.panel))));
  const first = (tab: DockTab) => inRow(tab) && (tab.zoomed || compact() || !!row().first?.includes(tab.panel));
  const last = (tab: DockTab) => inRow(tab) && (tab.zoomed || compact() || !!row().last?.includes(tab.panel));
  /** More than one group shows: Maximize has something to hide. */
  const several = () => {
    const layout = state().layout;
    return groupsOf(layout.center) + groupsOf(docked("right")) + groupsOf(docked("left")) + (shown("bottom") ? groupsOf(layout.bottom?.layout) : 0) > 1;
  };

  const forget = (key: string) => {
    const { [key]: _, ...panels } = state().panels;
    setPanelsIn(props.host, props.workspace, { ...state(), panels });
  };
  /** Closes a tab, a group's last one too: a dock left without panels hides (its drawer or sheet put away). */
  const close = (key: string) => {
    const side = sideOf(key);
    closePanelIn(props.host, props.workspace, key);
    if (side && compact() && !keysIn(state().layout[side]?.layout).length) area?.setDockOpen(side, false);
  };
  /** Every tab closes but the conversation's, and the launcher alone in the center (which holds its place). */
  const closable = (key: string) => key !== conversationKey && !(panelOf(key)?.kind === "launcher" && keysIn(state().layout.center).join() === key);
  /** A New tab beside the panel at `key`: the launcher, as a tab of its own. */
  const newTab = (key: string) => openBeside(props.host, props.workspace, key, { kind: "launcher", id: newPanelId() });

  /** The docks' toggles, at the window's top right as VS Code's layout controls: lit while their dock shows. */
  const DockToggles = () => (
    <View accessibilityLabel="Panels" role="toolbar" class="flex-row items-center gap-0.5">
      <IconButton
        small
        icon={shown("bottom") ? PanelBottomClose : PanelBottom}
        label={shown("bottom") ? "Hide bottom panel" : "Show bottom panel"}
        shortcut={keys.terminal}
        onPress={() => toggle("bottom")}
        class={shown("bottom") ? "bg-selected" : ""}
      />
      <IconButton
        small
        icon={shown("right") ? PanelRightClose : PanelRight}
        label={shown("right") ? "Hide side panel" : "Show side panel"}
        shortcut={keys.panel}
        onPress={() => toggle("right")}
        class={shown("right") ? "bg-selected" : ""}
      />
    </View>
  );
  /** Shows or hides a dock; an empty one opens with the launcher. */
  const toggle = (side: Side) => {
    if (keysIn(state().layout[side]?.layout).length) area?.toggleDock(side);
    else openPanelIn(props.host, props.workspace, { kind: "launcher", id: newPanelId() }, side);
  };

  /** The start of a group's tab bar: in the title bar's first group, the window's own controls (the sidebar's toggle while it is hidden). */
  const Prefix = (tab: DockTab) => (
    <If when={first(tab) && props.leading}>
      <TitleBar inset={island} fit>
        {props.leading?.()}
      </TitleBar>
    </If>
  );

  /**
   * The end of a group's tab bar, for its shown tab: New tab after the tabs, then the session's actions while the
   * conversation shows, Maximize, and at the window's top right the docks' toggles. In the title bar's row it is the
   * window's title bar: it drags the window and keeps clear of its controls.
   */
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

  /** Islands: each group a pane of its own, half the pane's inset around it so two are an inset apart. */
  const islands = () => insetPanes() && !compact();
  const gap = () => (islands() ? token("pane-inset") / 2 : 0);
  /** The area's own place: islands reach the window's edges an inset away (their margins in it); else one pane. */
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
          // Works around nsh 0.8.1: given a layout whose groups lack the ids it assigned, the area makes its groups
          // again, and the conversation's views, moved into the new ones, take no more presses. So the workspace's
          // layout becomes the area's own, ids and all, before anything edits it; `showIn` keeps them. Drop this once
          // nsh keeps a group whose id the app left out (dock.test.tsx: "with a panel open the conversation…").
          void ref.layout().then(setLayout);
        }}
        class="flex-1"
        layout={state().layout}
        onLayoutChange={({ layout }) => reported(layout)}
        onPanelRemove={({ panel }) => forget(panel)}
        onDockOpenChange={({ placement, open }) => placement !== "left" && placement !== "center" && presented.update((was) => ({ ...was, [placement]: open }))}
        compact={phone || undefined}
        panels={[{ id: conversationKey, closable: false }]}
        groupClass={`flex-1 bg-background ${islands() ? "overflow-hidden rounded-(--radius-pane) border border-line shadow-xs" : ""}`}
        groupStyle={{ margin: gap() }}
        // A phone's bar draws no line of its own: its tabs do, so the conversation alone has no bar at all.
        tabBarClass={`flex-row bg-background ${phone ? "" : "border-b border-line"}`}
        tabClass="group self-stretch"
        contentClass="flex-1"
        // Flush, a hairline in the line color sets the groups apart; islands have their gap. Under the pointer the
        // handle's grip grows in, and lengthens while dragged.
        handleClass={islands() ? "" : "bg-line"}
        handleThumbClass={gripClass}
        handleAccessibilityLabel="Resize the panel"
        dropIndicatorClass="m-1 rounded-(--radius) border border-ring bg-primary/10"
        drawerClass="border-l border-border bg-background shadow-2xl"
        sheetClass="overflow-hidden rounded-t-(--radius-pane) border-t border-border bg-background shadow-2xl"
        backdropClass="bg-scrim"
        renderPanel={(panel) =>
          panel.id === conversationKey ? (
            props.conversation()
          ) : (
            <Content
              host={props.host}
              workspace={props.workspace}
              session={props.session}
              id={panel.id}
              onOpen={(chosen) => replacePanel(props.host, props.workspace, panel.id, chosen)}
            />
          )
        }
        // Each part one view whatever it shows (the area places a component's root by its first kind).
        renderTab={(tab) => (
          <View class="flex-1">
            <If when={!bare(tab.panel)}>
              <If
                when={tab.panel === conversationKey && groupHolding(tab.panel)?.panels.length === 1}
                else={
                  <Tab
                    title={title(tab.panel)}
                    icon={iconOf(panelOf(tab.panel))}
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
        renderDock={(dock: DockInfo) => (
          <If when={compact() && (dock.placement === "right" || dock.placement === "bottom") ? dock.placement : undefined}>
            {(side) => (
              <CompactHeader
                title={side() === "bottom" && keysIn(state().layout.bottom?.layout).every((key) => panelOf(key)?.kind === "terminal") ? "Terminal" : "Panels"}
                onClose={() => area?.setDockOpen(side(), false)}
              />
            )}
          </If>
        )}
        renderDragPreview={(tab) => <DragPreview title={title(tab.panel)} icon={iconOf(panelOf(tab.panel))} />}
      />
    </View>
  );
}
