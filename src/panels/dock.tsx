// A session's main pane as a dock, as T3 Code's right panel and VS Code's
// workbench: the conversation in the center, the panels (`index.ts`) in a dock
// at the right and terminals in one at the bottom, each a tab the user drags
// into another group, to a group's edge (a split of its own) or into the center
// beside the conversation. nsh's `DockArea` owns all of that, the resizing and
// the zoom, and keeps every panel's content alive as it moves; this file is its
// look: tabs with the panel's icon and title (the icon turns into Close under
// the pointer, as T3 Code's), a toolbar at the end of each group's bar (New
// terminal, Maximize, Hide), quiet hairline handles whose grip grows in under
// the pointer, and a drop target in the primary tint.
//
// The conversation alone in its group has no tab bar: its tab draws nothing, so
// the pane reads as a plain conversation until a panel sits beside it. Narrower
// than 600 points (a narrow window, a tablet's slide over) the area presents
// itself for one screen, as nsh's compact dock does: the right dock a drawer
// over the conversation and the bottom one a sheet; phones always do, with a
// header to close them, as Android's side sheets and iOS's sheets have.
import { cleanup, effect, platform, signal, Text, untracked, View } from "nsh";
import { Button, DockArea, type DockAreaRef, type DockInfo, type DockTab } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Icon } from "nsh-icon";
import { Bot, FileDiff, FileText, Globe, ListTodo, Maximize2, MessageSquare, Minimize2, PanelBottomClose, PanelRightClose, Plus, SquareTerminal, X } from "nsh-icon-lucide";
import { keys } from "../components/command-palette";
import type { Host } from "../host";
import { phone, touch } from "../nav";
import { focusRing } from "../ui/focus-ring";
import { glyph, terminal } from "../ui/glyph";
import { IconButton, Tip } from "../ui/icon-button";
import { iconSize, small } from "../ui/scale";
import { BrowserPanel } from "./browser";
import { ChangesPanel } from "./changes";
import { FilePanel } from "./file";
import { conversationKey, dockControls, keysIn, newPanelId, openPanel, type Panel, panelsOf, panelTitle, requested, setPanels, type Side } from "./index";
import { PlanPanel } from "./plan";
import { SubagentPanel } from "./subagent";
import { TerminalPanel } from "./terminal";

/** A file's name: the path's last part. */
const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
/** A page's host (`localhost:3000`), or the address as given when it is not a URL. */
const pageName = (url: string) => {
  try {
    return new URL(url).host || url || "New page";
  } catch {
    return url || "New page";
  }
};

/** A panel's own title, from what it shows (a panel's live title, `setPanelTitle`, goes over it). */
export function titleOf(panel: Panel | undefined): string {
  switch (panel?.kind) {
    case "file":
      return baseName(panel.path);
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
    case undefined:
      return "Conversation";
  }
}

/** A panel's icon by its kind; the conversation's a speech bubble. */
export function iconOf(panel: Panel | undefined): string {
  switch (panel?.kind) {
    case "file":
      return FileText;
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
    case undefined:
      return MessageSquare;
  }
}

/** A pointer hovers: the tab's close button waits under it in the icon's place; a finger gets it beside the shown tab's title. */
const hovers = !touch && !terminal;

/** The panel's content, by its key: the component its kind's owner draws, following the panel as it changes (a file at another line). */
function Content(props: { host: Host; session: string; id: string }) {
  const panel = () => panelsOf(props.host, props.session).panels[props.id];
  const file = () => {
    const shown = panel();
    return shown?.kind === "file" ? shown : undefined;
  };
  const changes = () => {
    const shown = panel();
    return shown?.kind === "changes" ? shown : undefined;
  };
  const browser = () => {
    const shown = panel();
    return shown?.kind === "browser" ? shown : undefined;
  };
  const shell = () => {
    const shown = panel();
    return shown?.kind === "terminal" ? shown : undefined;
  };
  const subagent = () => {
    const shown = panel();
    return shown?.kind === "subagent" ? shown : undefined;
  };
  return (
    <View class="flex-1 bg-background">
      <If when={file()}>{(shown) => <FilePanel host={props.host} session={props.session} panel={shown()} />}</If>
      <If when={changes()}>{(shown) => <ChangesPanel host={props.host} session={props.session} panel={shown()} />}</If>
      <If when={browser()}>{(shown) => <BrowserPanel host={props.host} session={props.session} panel={shown()} />}</If>
      <If when={shell()}>{(shown) => <TerminalPanel host={props.host} session={props.session} panel={shown()} />}</If>
      <If when={subagent()}>{(shown) => <SubagentPanel host={props.host} session={props.session} panel={shown()} />}</If>
      <If when={panel()?.kind === "plan"}>
        <PlanPanel host={props.host} session={props.session} />
      </If>
    </View>
  );
}

/** A tab: the panel's icon (Close in its place under the pointer) and title; the shown one on the selection's fill. */
function Tab(props: { title: string; icon: string; active: boolean; closable: boolean; onClose: () => void }) {
  const close = (place: string) => (
    <Button
      onPress={props.onClose}
      accessibilityLabel={`Close ${props.title}`}
      tooltip={<Tip label="Close tab" />}
      hitSlop={4}
      class={`items-center justify-center rounded-sm hover:bg-hover active:bg-selected ${focusRing} ${place}`}
    >
      <If when={glyph(X)} else={<Icon icon={X} size={iconSize.tiny} class="text-muted-foreground hover:text-foreground" />}>
        {(character) => <Text class="text-muted-foreground">{character()}</Text>}
      </If>
    </Button>
  );
  return (
    // The bar's hairline runs under every tab and on under the toolbar (`Toolbar`), so a bar with no tab drawn has none.
    <View class="border-b border-line px-0.5 py-1">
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
function CompactHeader(props: { side: Side; onClose: () => void }) {
  return (
    <View class="min-h-(--control-touch) flex-row items-center border-b border-line pr-1 pl-4">
      <Text class="flex-1 text-base font-semibold text-foreground">{props.side === "bottom" ? "Terminal" : "Panels"}</Text>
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
 * A session's main pane: `conversation` in the center and its panels docked around it. While it is on screen it is
 * the shown session's dock (`dockControls`): the header's toggles, the palette's commands and their shortcuts act on it.
 */
export function PanelDock(props: { host: Host; session: string; conversation: () => JSX.Element }) {
  const state = () => panelsOf(props.host, props.session);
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

  const controls = { host: props.host, session: props.session, shown, toggle: (side: Side) => area?.toggleDock(side) };
  dockControls.set(controls);
  cleanup(() => untracked(dockControls) === controls && dockControls.set(undefined));

  // A panel opened (`openPanel`) is in the layout already, shown in its group and its dock open. Compactly the area
  // shows a dock only when asked: it presents the drawer or sheet that holds it, and that group, after the new layout.
  let handled = untracked(requested)?.seq ?? 0;
  effect(() => {
    const request = requested();
    if (!request || request.seq <= handled || request.host !== props.host || request.session !== props.session) return;
    handled = request.seq;
    queueMicrotask(() =>
      untracked(() => {
        const side = sideOf(request.key);
        if (side && compact()) area?.setDockOpen(side, true);
        area?.selectPanel(request.key);
      }),
    );
  });

  /** The conversation is alone in its group: its tab bar draws nothing (no tab, no toolbar, no hairline). */
  const alone = (key: string) => key === conversationKey && keysIn(state().layout.center).length === 1;
  const panelOf = (key: string) => state().panels[key];
  const title = (key: string) => panelTitle(props.host, props.session, key) ?? titleOf(panelOf(key));

  const forget = (key: string) => {
    const { [key]: _, ...panels } = state().panels;
    setPanels(props.host, props.session, { ...state(), panels });
  };

  /** The end of a group's tab bar, for its shown tab: a new terminal beside a terminal, Maximize, and hiding the dock. */
  const Toolbar = (tab: DockTab) => {
    const side = sideOf(tab.panel);
    return (
      <View class="flex-1 flex-row items-center justify-end gap-0.5 self-stretch border-b border-line px-1.5">
        <If when={panelOf(tab.panel)?.kind === "terminal"}>
          <IconButton small icon={Plus} label="New terminal" onPress={() => openPanel(props.host, props.session, { kind: "terminal", id: newPanelId() })} />
        </If>
        <If when={!compact()}>
          <IconButton small icon={tab.zoomed ? Minimize2 : Maximize2} label={tab.zoomed ? "Restore" : "Maximize"} onPress={() => area?.toggleZoom(tab.group)} />
        </If>
        <If when={side && !compact()}>
          <IconButton
            small
            icon={side === "bottom" ? PanelBottomClose : PanelRightClose}
            label={side === "bottom" ? "Hide terminal" : "Hide panel"}
            shortcut={side === "bottom" ? keys.terminal : keys.panel}
            onPress={() => side && area?.toggleDock(side)}
          />
        </If>
      </View>
    );
  };

  return (
    <View class="min-h-0 flex-1" onLayout={({ bounds }) => width.set(bounds.size.width)}>
      <DockArea
        ref={(ref) => {
          area = ref;
          // The layout as the area holds it, its nodes' ids assigned, before the app edits it: nsh 0.8.1's area given
          // a layout without them builds its groups again, and the conversation's views, moved into the new ones, no
          // longer take presses. Edits of a reported layout keep the ids (`showIn`).
          void ref.layout().then((layout) => setPanels(props.host, props.session, { ...untracked(state), layout }));
        }}
        class="flex-1"
        layout={state().layout}
        onLayoutChange={({ layout }) => setPanels(props.host, props.session, { ...untracked(state), layout })}
        onPanelRemove={({ panel }) => forget(panel)}
        onDockOpenChange={({ placement, open }) => placement !== "left" && placement !== "center" && presented.update((was) => ({ ...was, [placement]: open }))}
        compact={phone || undefined}
        panels={[{ id: conversationKey, closable: false }]}
        groupClass="flex-1 bg-background"
        tabBarClass="flex-row bg-background"
        tabClass="group"
        contentClass="flex-1"
        dockClass="bg-background"
        // Quiet: a hairline in the line color; under the pointer its grip grows in, and lengthens while dragged.
        handleClass="bg-line"
        handleThumbClass="h-11 w-[3px] scale-y-0 rounded-full bg-muted-foreground opacity-0 transition duration-150 ease-out group-hover:scale-y-[0.45] group-hover:opacity-40 group-active:scale-y-100 group-active:opacity-80"
        handleAccessibilityLabel="Resize the panel"
        dropIndicatorClass="m-1 rounded-(--radius) border border-ring bg-primary/10"
        drawerClass="border-l border-border bg-background shadow-2xl"
        sheetClass="overflow-hidden rounded-t-(--radius-pane) border-t border-border bg-background shadow-2xl"
        backdropClass="bg-scrim"
        renderPanel={(panel) =>
          panel.id === conversationKey ? props.conversation() : <Content host={props.host} session={props.session} id={panel.id} />
        }
        renderTab={(tab) => (
          <If when={!alone(tab.panel)} else={<View />}>
            <Tab title={title(tab.panel)} icon={iconOf(panelOf(tab.panel))} active={tab.active} closable={tab.closable} onClose={() => area?.closePanel(tab.panel)} />
          </If>
        )}
        renderToolbar={(tab) => (
          <If when={!alone(tab.panel)} else={<View />}>
            {Toolbar(tab)}
          </If>
        )}
        renderDock={(dock: DockInfo) => (
          <If when={compact() && (dock.placement === "right" || dock.placement === "bottom") ? dock.placement : undefined}>
            {(side) => <CompactHeader side={side()} onClose={() => area?.setDockOpen(side(), false)} />}
          </If>
        )}
        renderDragPreview={(tab) => <DragPreview title={title(tab.panel)} icon={iconOf(panelOf(tab.panel))} />}
      />
    </View>
  );
}
