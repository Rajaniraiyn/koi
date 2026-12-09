// The stacked layout's panels: one full-height page over the conversation, as phones open a detail. It slides in from the
// trailing edge over a dimmed conversation and goes back the way phones go back: its back button, Android's back
// (following the predictive back gesture), or a swipe toward the trailing edge, tracked by the finger and settled
// with the release's velocity, as the sessions drawer is from the other side. A swipe toward the leading edge over
// the conversation opens the panels: sessions, conversation and panels lie along the layout's direction, left to right
// (mirrored from right to left, `rightToLeft()`). The swipes are a hand's on the glass, a finger's or a pen's (the input
// in use, never the room): in a narrow desktop window a mouse's drag selects and scrolls, and the header's buttons and
// the Panels toggle are its way.
// Its header names the panel shown, whose title is the menu of the open panels; every panel stays mounted, so a
// terminal, a page or a scroll position is as it was left.
import { cleanup, computed, createAnimatedValue, effect, keyboardFrame, Overlay, reduceMotion, safeArea, signal, Text, untracked, View, windowSize } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { BackHandler } from "nsh/mobile";
import { atHome } from "../app/nav";
import { direct } from "../lib/input";
import { conventions } from "../lib/traits";
import { IconButton } from "../ui/button";
import { structural } from "../ui/motion";
import { bar } from "../ui/scale";
import { rightToLeft } from "../ui/space";
import { Menu, type MenuAction, MenuTrigger } from "../ui/menu";
import * as icon from "../ui/icon";

/** How far ahead a flick carries the page when it decides open or shut (seconds of its release velocity). */
const projection = 0.2;
/** How far the predictive back gesture moves the page before letting go, of its width. */
const peek = 0.3;
const swipe = { activeOffsetX: 12, failOffsetY: 12 } as const;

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
  /** The panel at `key` is a new tab's page (the launcher): it offers every kind itself. */
  fresh: (key: string) => boolean;
  onNew: () => void;
  onClose: (key: string) => void;
  children: JSX.Element;
}) {
  const page = props.page;
  const visible = () => atHome() && page.open();

  const width = () => windowSize().width;
  /** 1 from left to right, -1 from right to left, where the page lies off the left edge. */
  const way = () => (rightToLeft() ? -1 : 1);
  // How far the page is from covering the screen, in points along the layout's direction: 0 up, `width()` gone
  // (negative from right to left, as a drag's translation is). Drags drive it on the UI thread.
  const x = createAnimatedValue(untracked(() => way() * width()));
  /** `x` turned back along the layout's direction: 0 up, `width()` gone. */
  const away = () => (rightToLeft() ? x.mul(-1) : x);
  // One binding. The swipes are a hand's on the glass (`direct()`): with a mouse or a trackpad neither the page nor the
  // conversation has a pan at all, neither the binding nor its handlers (a view pans while it has either, and a
  // release's velocity alone would fling the page), so their drags select and scroll.
  const bound = { x };
  const opens = () => atHome() && page.panels().length > 0 && direct();
  const offset = () => away().interpolate({ inputRange: [0, width()], outputRange: [0, way() * width()], extrapolate: "clamp" });
  const dim = () => away().interpolate({ inputRange: [0, width()], outputRange: [1, 0], extrapolate: "clamp" });

  // Placed while it is up, moving or dragged; out of the layout at rest away, its panels still mounted.
  const out = signal(false);
  let target = untracked(width);
  const moveTo = async (to: number, velocity?: number) => {
    target = to;
    if (to === 0) out.set(true);
    if (reduceMotion()) x.set(way() * to);
    else await x.spring(way() * to, { ...structural, velocity: velocity === undefined ? undefined : way() * velocity });
    if (target > 0) out.set(false);
  };
  effect(() => {
    const to = visible() ? 0 : width();
    untracked(() => to !== target && void moveTo(to));
  });
  // Nothing to show (another session took its panels, or the page was asked for with none): the page goes, however it
  // came up, so it is never a header over a blank body.
  effect(() => {
    if (page.open() && !page.panels().length) untracked(() => page.setOpen(false));
  });

  const release = (value: number | undefined, moved: number) => {
    const at = Math.max(0, Math.min(way() * (value ?? 0), width()));
    const velocity = way() * moved;
    x.set(way() * at);
    const open = at + velocity * projection < width() / 2;
    void moveTo(open ? 0 : width(), velocity);
    page.setOpen(open);
  };
  const back = () => page.setOpen(false);

  // While the page is up Back takes it away, and Android's predictive back moves it as the finger goes; otherwise the
  // listeners are gone, so the stack under it keeps its own.
  effect(() => {
    if (!visible()) return;
    cleanup(BackHandler.on("press", () => (back(), true)));
    cleanup(
      BackHandler.on("progress", ({ phase, progress }) => {
        if (phase === "start" || phase === "move") x.set(way() * progress * peek * width());
        else if (phase === "cancel") void moveTo(0);
      }),
    );
  });

  const close = (key: string) => {
    if (page.panels().length > 1) return props.onClose(key);
    // The last one stays on the page while it goes.
    void moveTo(width()).then(() => props.onClose(key));
    back();
  };

  return (
    <View class="flex-1">
      <View
        pan={opens() ? bound : undefined}
        panActivation={{ ...swipe, direction: rightToLeft() ? "right" : "left" }}
        onPanStart={opens() ? () => out.set(true) : undefined}
        onPanEnd={opens() ? (e) => release(e.value?.x, e.velocity.x) : undefined}
        class="flex-1"
      >
        {props.children}
      </View>
      <Overlay style={{ top: 0, right: 0, bottom: 0, left: 0, display: out() && atHome() ? "flex" : "none" }}>
        <View accessibilityElementsHidden class="absolute inset-0 bg-scrim" style={{ opacity: dim() }} />
        <View
          accessibilityLabel="Panels"
          accessibilityElementsHidden={!visible()}
          importantForAccessibility={visible() ? "yes" : "no-hide-descendants"}
          pan={direct() ? bound : undefined}
          panActivation={{ ...swipe, direction: rightToLeft() ? "left" : "right" }}
          onPanEnd={direct() ? (e) => release(e.value?.x, e.velocity.x) : undefined}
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
                  {props.content(key())}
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
