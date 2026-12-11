// The stacked layout's panels: one full-height page over the conversation, as phones open a detail. It slides in from the
// trailing edge over a dimmed conversation and goes back the way phones go back: its back button, Android's back
// (following the predictive back gesture), or a swipe toward the trailing edge, tracked by the finger and settled
// with the release's velocity. A swipe toward the leading edge over the conversation opens the panels: sessions (the
// stack's root page, under the conversation), conversation and panels lie along the layout's direction, left to right
// (mirrored from right to left, `rightToLeft()`). The swipes are a hand's on the glass, a finger's or a pen's (the input
// in use, never the room): in a narrow desktop window a mouse's drag selects and scrolls, and the header's buttons and
// the Panels toggle are its way.
// Its header names the panel shown, whose title is the menu of the open panels; only that panel is mounted, and only
// while the page is out, the rest being data (`view.ts` keeps a scroll position, the host a terminal's output, `pages.ts`
// the pages that stay).
import { computed, effect, keyboardFrame, Overlay, safeArea, signal, Text, untracked, View, windowSize } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { atHome } from "../app/nav";
import { conventions } from "../lib/traits";
import { IconButton } from "../ui/button";
import { createEdgePage } from "../ui/edge-page";
import { ProgressiveBlur } from "../ui/progressive-blur";
import { bar } from "../ui/scale";
import { Menu, type MenuAction, MenuTrigger } from "../ui/menu";
import * as icon from "../ui/icon";

/** How far the predictive back gesture moves the page before letting go, of its width. */
const peek = 0.3;

/** The page's state, which the dock drives: the open panels, the one shown, whether the page is up. */
export type PhonePage = ReturnType<typeof createPhonePage>;

/** The page of `panels` (the open panels' keys, in the layout's order) of the conversation `slot` names: each
 * conversation remembers which of its panels was seen last. */
export function createPhonePage(panels: () => string[], slot: () => string) {
  const open = signal(false);
  /** The panels shown, the latest last: one closed gives its place to the one seen before it. */
  const seen = signal<Record<string, string[]>>({});
  const seenHere = () => seen()[slot()] ?? [];
  return {
    panels,
    shown: computed(() => seenHere().findLast((key) => panels().includes(key)) ?? panels().at(-1)),
    open: () => open(),
    setOpen: open.set,
    /** Shows the panel at `key`, bringing the page up. */
    show(key: string) {
      const at = untracked(slot);
      seen.update((all) => ({ ...all, [at]: [...(all[at] ?? []).filter((each) => each !== key && untracked(panels).includes(each)), key] }));
      open.set(true);
    },
  };
}

export function PhonePanels(props: {
  page: PhonePage;
  title: (key: string) => string;
  icon: (key: string) => string;
  content: (key: string) => JSX.Element;
  /** Panels of other conversations kept mounted, out of sight, for their conversations to come back to (a page's view). */
  parked: () => string[];
  /** A browser page of the shown conversation's that stays mounted while it is not the one shown (`pages.ts`). */
  kept: (key: string) => boolean;
  /** The panel at `key` is a new tab's page (the launcher): it offers every kind itself. */
  fresh: (key: string) => boolean;
  onNew: () => void;
  /** Puts the new panel's page (the launcher) in place without showing it, and gives its key: a swipe brings the page up
   * while there is no panel, as the header's button does, and the page has the launcher under the finger. */
  onReady: () => string;
  onClose: (key: string) => void;
  children: JSX.Element;
}) {
  const page = props.page;
  const visible = () => atHome() && page.open();
  // Dismissed, the page still slides away over the conversation, whose presses it must not take meanwhile (as the
  // sessions drawer's, `pointerEvents` while shut).

  const width = () => windowSize().width;
  const back = () => page.setOpen(false);
  // How far the page is from covering the screen, in points along the layout's direction: 0 up, `width()` gone.
  const edge = createEdgePage({
    extent: width,
    shut: "extent",
    open: visible,
    setOpen: page.setOpen,
    // While the page is up Back takes it away, and Android's predictive back moves it as the finger goes; otherwise the
    // listeners are gone, so the stack under it keeps its own.
    back: { when: visible, press: back, peek },
  });
  const offset = () => edge.position().interpolate({ inputRange: [0, width()], outputRange: [0, edge.way() * width()], extrapolate: "clamp" });
  const dim = () => edge.position().interpolate({ inputRange: [0, width()], outputRange: [1, 0], extrapolate: "clamp" });
  // The conversation's blur sweeps in from the trailing edge the page comes from, as the drawer's does from its leading
  // one, so both edge pages answer a finger alike; even and whole once the page is up.
  const sweep = () => edge.position().interpolate({ inputRange: [0, width()], outputRange: [1, 0], extrapolate: "clamp" });
  // The swipes are a hand's on the glass: the conversation opens the page, the page puts itself away.
  const opener = edge.swipe(true, atHome);
  // With no panel the swipe brings up the launcher, as the header's button does: put in place as the finger starts, and
  // put away again if the page does not come up.
  let ready: string | undefined;
  const opening = {
    get pan() {
      return opener.pan;
    },
    get panActivation() {
      return opener.panActivation;
    },
    get onPanStart() {
      const start = opener.onPanStart;
      return start && (() => {
        if (!untracked(page.panels).length) ready = props.onReady();
        start();
      });
    },
    get onPanEnd() {
      return opener.onPanEnd;
    },
  };
  effect(() => {
    if (edge.out() || page.open() || ready === undefined) return;
    const key = ready;
    ready = undefined;
    untracked(() => page.panels().length === 1 && page.panels()[0] === key && props.onClose(key));
  });
  const closer = edge.swipe(false);

  // Nothing to show (another session took its panels, or the page was asked for with none): the page goes, however it
  // came up, so it is never a header over a blank body.
  effect(() => {
    if (page.open() && !page.panels().length) untracked(() => page.setOpen(false));
  });

  const close = (key: string) => {
    if (page.panels().length > 1) return props.onClose(key);
    // The last one stays on the page while it goes.
    void edge.moveTo(false).then(() => props.onClose(key));
    back();
  };

  return (
    <View class="flex-1">
      <View {...opening} class="flex-1">
        {props.children}
      </View>
      <Overlay style={{ top: 0, right: 0, bottom: 0, left: 0, display: edge.out() && atHome() ? "flex" : "none", pointerEvents: visible() ? "auto" : "none" }}>
        {/* Resting up, the opaque page hides the conversation: nothing blurs behind it. Hidden, not unmounted, so a page
            going away does not build the blur's layers on its first frame. */}
        <ProgressiveBlur edge="trailing" progress={sweep()} tint={false} overlay class="absolute inset-0" style={{ visibility: edge.restsOpen() ? "hidden" : "visible" }} />
        <View accessibilityElementsHidden class="absolute inset-0 bg-scrim" style={{ opacity: dim() }} />
        <View
          accessibilityLabel="Panels"
          accessibilityElementsHidden={!visible()}
          importantForAccessibility={visible() ? "yes" : "no-hide-descendants"}
          {...closer}
          class="absolute inset-0 bg-background shadow-2xl"
          // A class has no `max()` of the keyboard and the safe area: the bottom stays here. The top too: in an overlay
          // Android's host resolves `env(safe-area-inset-top)` to nothing, so the header went under the status bar.
          style={{ translate: [offset(), 0], paddingTop: safeArea().top, paddingBottom: keyboardFrame().height || safeArea().bottom }}
        >
          <Header panels={page.panels()} shown={page.shown()} fresh={props.fresh} title={props.title} icon={props.icon} onBack={back} onShow={page.show} onNew={props.onNew} onClose={close} />
          <View class="min-h-0 flex-1">
            <Each of={page.panels()}>
              {(key) => (
                <View class="absolute inset-0" style={{ display: key() === page.shown() ? "flex" : "none" }}>
                  {/* Only the panel shown is a view, and only while the page is out (a panel not shown is data); a kept page
                      stays. */}
                  <If when={(key() === page.shown() && edge.out()) || props.kept(key())}>{props.content(key())}</If>
                </View>
              )}
            </Each>
            <Each of={props.parked()}>
              {(key) => (
                <View class="absolute inset-0" style={{ display: "none" }}>
                  {props.content(key())}
                </View>
              )}
            </Each>
          </View>
        </View>
      </Overlay>
    </View>
  );
}

type Choice = "new" | "close" | `show:${string}`;

/** Back, the panel's title as the menu of the open panels (and New panel, Close), and New panel. On a new tab's page,
 * which lists every kind itself, nothing repeats it: no New panel, and the title is the menu only while there are other
 * panels to switch to. */
function Header(props: {
  panels: string[];
  shown?: string;
  fresh: (key: string) => boolean;
  title: (key: string) => string;
  icon: (key: string) => string;
  onBack: () => void;
  onShow: (key: string) => void;
  onNew: () => void;
  onClose: (key: string) => void;
}) {
  const title = () => (props.shown ? props.title(props.shown) : "");
  const fresh = () => !!props.shown && props.fresh(props.shown);
  const items = (): MenuAction<Choice>[] => [
    ...props.panels.map((key): MenuAction<Choice> => ({ id: `show:${key}`, label: props.title(key), icon: props.icon(key), checked: key === props.shown })),
    { id: "new", label: "New panel", icon: icon.add, separated: true },
    { id: "close", label: `Close ${title()}`, icon: icon.close, destructive: true },
  ];
  const choose = (id: Choice) => {
    if (id === "new") return props.onNew();
    if (id !== "close") return props.onShow(id.slice("show:".length));
    if (props.shown) props.onClose(props.shown);
  };
  return (
    // As tall as every header (`--bar`), the system's over the conversation among them: Material's top app bar,
    // UIKit's navigation bar. The page under it already starts below the status bar.
    <View role="toolbar" accessibilityLabel="Panel" class={`${bar} flex-row items-center gap-(--bar-gap) border-b-(length:--hairline) border-line px-(--bar-inset)`}>
      <IconButton icon={icon.back} label="Back" onPress={props.onBack} />
      <View class={`min-w-0 flex-1 flex-row ${conventions.titleAlign === "center" ? "justify-center" : ""}`}>
        <If when={!fresh() || props.panels.length > 1} else={<Text role="header" class="line-clamp-1 shrink self-center text-base font-semibold text-foreground">{title()}</Text>}>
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
      </View>
      <If when={!fresh()}>
        <IconButton icon={icon.add} label="New panel" onPress={props.onNew} />
      </If>
    </View>
  );
}
