// The stacked layout's panels: one page of the app's native stack over the session, as phones open a detail (`nav.ts`:
// the `panels` route, one constant). The system's back, Android's predictive back and UIKit's interactive pop take it
// away natively, driven by the system; what it shows is data. A swipe toward the leading edge over the conversation
// brings it, with the launcher where there is no panel (a push cannot follow the finger, so the swipe decides on its
// release and the stack animates the push): sessions (the stack's root page, under the conversation), conversation and
// panels lie along the layout's direction, left to right (mirrored from right to left, `rightToLeft()`). The swipe is a
// hand's on the glass, a finger's or a pen's (the input in use, never the room): in a narrow desktop window a mouse's
// drag selects and scrolls, and the header's buttons and the Panels toggle are its way.
// Its header names the panel shown, whose title is the menu of the open panels; only that panel is mounted, and only
// while the page is up, the rest being data (`view.ts` keeps a scroll position, the host a terminal's output, `pages.ts`
// the pages that stay).
import { computed, createAnimatedValue, effect, keyboardFrame, safeArea, signal, Text, untracked, View, windowSize, type PanActivation, type PanEvent } from "nsh";
import { NavPage } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { atHome, hidePanels, panelsUp, quick, showPanels } from "../app/nav";
import { direct } from "../lib/input";
import { IconButton } from "../ui/button";
import { Header as DesktopHeader, systemHeader } from "../ui/header";
import { settle } from "../ui/motion";
import { Menu, type MenuAction, MenuTrigger } from "../ui/menu";
import { rightToLeft, stacked } from "../ui/space";
import { dockControls } from "./index";
import * as icon from "../ui/icon";

/** How far the finger goes along the page's way before it decides, in the screen's widths, and how far ahead a flick
 * carries it (seconds of its release velocity). */
const decides = 0.5;
const projection = 0.2;
/** How a drag has to start to take the page: a horizontal one past this slop, that a vertical one does not beat. */
const activation = { activeOffsetX: 12, failOffsetY: 12 } as const;

/** The page's state, which the dock drives: the open panels, the one shown, whether the page is up. */
export type PhonePage = ReturnType<typeof createPhonePage>;

/** The page of `panels` (the open panels' keys, in the layout's order) of the conversation `slot` names: each
 * conversation remembers which of its panels was seen last. Whether the page is up is the stack's (`nav.ts`). */
export function createPhonePage(panels: () => string[], slot: () => string) {
  /** The panels shown, the latest last: one closed gives its place to the one seen before it. */
  const seen = signal<Record<string, string[]>>({});
  const seenHere = () => seen()[slot()] ?? [];
  /** The last panel is going: it stays on the page while the page slides away, and holds nothing meanwhile. */
  const closing = signal(false);
  return {
    closing,
    panels,
    shown: computed(() => seenHere().findLast((key) => panels().includes(key)) ?? panels().at(-1)),
    open: () => panelsUp(),
    hide: hidePanels,
    /** Shows the panel at `key`, bringing the page up. */
    show(key: string) {
      const at = untracked(slot);
      seen.update((all) => ({ ...all, [at]: [...(all[at] ?? []).filter((each) => each !== key && untracked(panels).includes(each)), key] }));
      showPanels();
    },
  };
}

/** What the page shows, which the dock gives (`dock.tsx`): the panels' data and how each is drawn. */
export interface PhonePanels {
  page: PhonePage;
  title: (key: string) => string;
  icon: (key: string) => string;
  content: (key: string) => JSX.Element;
  /** A browser page of the shown conversation's that stays mounted while it is not the one shown (`pages.ts`). */
  kept: (key: string) => boolean;
  /** The panel at `key` is a new tab's page (the launcher): it offers every kind itself. */
  fresh: (key: string) => boolean;
  onNew: () => void;
  /** Puts the new panel's page (the launcher) in place without showing it, and gives its key: a swipe brings the page up
   * while there is no panel, as the header's button does, and the page has the launcher under the finger. */
  onReady: () => string;
  onClose: (key: string) => void;
}

/** The conversation, which a swipe toward the leading edge takes the panels' page over. */
export function PhoneConversation(props: { panels: PhonePanels; children: JSX.Element }) {
  const page = props.panels.page;
  // The pan binds a value nothing reads: the drag is tracked on the UI thread, and only its release matters.
  const bound = { x: createAnimatedValue(0) };
  const active = () => stacked() && direct() && atHome();
  const direction = (): PanActivation => ({ ...activation, direction: rightToLeft() ? "right" : "left" });
  const release = (e: PanEvent) => {
    if (e.cancelled) return;
    const way = rightToLeft() ? 1 : -1;
    const width = windowSize().width;
    const along = way * e.translation.x;
    if (along + way * e.velocity.x * projection <= width * decides) return;
    // With no panel the page opens on the launcher, as the header's button does.
    if (!untracked(page.panels).length) page.show(props.panels.onReady());
    else showPanels();
  };
  return (
    <View pan={active() ? bound : undefined} panActivation={direction()} onPanEnd={active() ? release : undefined} class="min-h-0 flex-1">
      {props.children}
    </View>
  );
}

/** The route's page: the header (the system's, or the desktops' own), and the panel shown under it. */
export function PanelsPage() {
  const panels = () => dockControls()?.page?.phone;
  // Nothing to show (another session took its panels, the dock went, or the page was asked for with none): the page
  // goes, however it came up, so it is never a header over a blank body.
  effect(() => {
    const here = panels();
    if (!here || !here.page.panels().length) untracked(hidePanels);
  });
  return (
    <NavPage
      title={titleOf(panels())}
      headerTitle={<If when={panels()}>{(here) => <Switcher panels={here()} />}</If>}
      headerRight={<If when={panels()}>{(here) => <NewPanel panels={here()} />}</If>}
      {...systemHeader}
      animation={quick() ? "none" : "default"}
      class="bg-background"
      header={<If when={panels()}>{(here) => <Bar panels={here()} />}</If>}
    >
      <View
        accessibilityLabel="Panels"
        class="flex-1 pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]"
        // A class has no `max()` of the keyboard and the safe area: the bottom stays here.
        style={{ paddingBottom: keyboardFrame().height || safeArea().bottom }}
      >
        <If when={panels()}>{(here) => <Body panels={here()} />}</If>
      </View>
    </NavPage>
  );
}

const titleOf = (panels?: PhonePanels) => {
  const shown = panels?.page.shown();
  return shown && panels ? panels.title(shown) : "Panels";
};

/** The panels, one on top: only the one shown is a view (a panel not shown is data); a kept page stays. */
function Body(props: { panels: PhonePanels }) {
  const here = props.panels;
  return (
    <View class="min-h-0 flex-1">
      <Each of={here.page.panels()}>
        {(key) => (
          <View class="absolute inset-0" style={{ display: key() === here.page.shown() ? "flex" : "none" }}>
            <If when={key() === here.page.shown() || here.kept(key())}>{here.content(key())}</If>
          </View>
        )}
      </Each>
    </View>
  );
}

type Choice = "new" | "close" | `show:${string}`;

/** Closing a panel: the last one stays on the page while it slides away, then goes. */
function close(here: PhonePanels, key: string) {
  if (here.page.panels().length > 1) return here.onClose(key);
  here.page.closing.set(true);
  hidePanels();
  setTimeout(() => (here.onClose(key), here.page.closing.set(false)), settle);
}

/** The panel's title as the menu of the open panels (and New panel, Close). On a new tab's page, which lists every kind
 * itself, nothing repeats it: no New panel, and the title is the menu only while there are other panels to switch to. */
function Switcher(props: { panels: PhonePanels }) {
  const here = props.panels;
  const shown = () => here.page.shown();
  const title = () => titleOf(here);
  const fresh = () => !!shown() && here.fresh(shown() ?? "");
  const items = (): MenuAction<Choice>[] => [
    ...here.page.panels().map((key): MenuAction<Choice> => ({ id: `show:${key}`, label: here.title(key), icon: here.icon(key), checked: key === shown() })),
    { id: "new", label: "New panel", icon: icon.add, separated: true },
    { id: "close", label: `Close ${title()}`, icon: icon.close, destructive: true },
  ];
  const choose = (id: Choice) => {
    if (id === "new") return here.onNew();
    if (id !== "close") return here.page.show(id.slice("show:".length));
    const key = untracked(shown);
    if (key) close(here, key);
  };
  return (
    <If when={!fresh() || here.page.panels().length > 1} else={<Text role="header" class="line-clamp-1 shrink self-center text-base font-semibold text-foreground">{title()}</Text>}>
      <Menu
        items={items()}
        onSelect={choose}
        accessibilityLabel="Open panels"
        refocus={false}
        trigger={
          <MenuTrigger accessibilityLabel="Open panels" chevron>
            <Text class="line-clamp-1 shrink text-base font-semibold text-foreground">{title()}</Text>
          </MenuTrigger>
        }
      />
    </If>
  );
}

/** New panel; a new tab's page lists every kind itself, so it has none. */
function NewPanel(props: { panels: PhonePanels }) {
  const fresh = () => {
    const shown = props.panels.page.shown();
    return !!shown && props.panels.fresh(shown);
  };
  return (
    <If when={!fresh()}>
      <IconButton kind="bar" icon={icon.add} label="New panel" onPress={props.panels.onNew} />
    </If>
  );
}

/** The desktops' and the web's header (the phones show the system's): Back, the switcher, New panel; as tall as every
 * header (`--bar`), the system's among them. */
function Bar(props: { panels: PhonePanels }) {
  return (
    <View role="toolbar" accessibilityLabel="Panel">
      <DesktopHeader title={titleOf(props.panels)} onBack={hidePanels} reveal={() => <Switcher panels={props.panels} />} right={<NewPanel panels={props.panels} />} />
    </View>
  );
}
