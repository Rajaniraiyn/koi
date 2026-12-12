// A page that comes in from an edge of the window under the finger: the stacked layout's sessions drawer and its panels'
// page. Both are one animated value, `x`, which a drag moves 1:1 on the UI thread (a binding, never JS per frame), a
// release settles on the app's structural spring carrying the gesture's velocity (`motion.ts`), and Android's back
// gesture moves as the finger goes. An edge page owns that mechanics; its caller keeps what differs: which end is
// open, how far it travels, the layers it binds to `position()`, and what its open state is.
//
// The edge is the leading one, so in a right-to-left layout (`rightToLeft()`) everything mirrors: `x` runs negative (a
// drag's translation does), and the progress the layers read is `x` turned back (`position()`). A keystroke's change
// lands at once, and so does every change under reduced motion.
import { cleanup, createAnimatedValue, effect, reduceMotion, signal, untracked, type AnimatedNode, type AnimatedValue, type PanActivation, type PanEvent } from "nsh";
import { BackHandler } from "nsh/mobile";
import { direct } from "../lib/input";
import { structural } from "./motion";
import { rightToLeft } from "./space";

/** How a drag has to start to take the page: a horizontal one past this slop, that a vertical one does not beat. */
export const edgeSwipe = { activeOffsetX: 12, failOffsetY: 12 } as const;
/** How far ahead a flick carries the page when it decides open or shut (seconds of its release velocity). */
const projection = 0.2;

/** What a view spreads to take the page's drag: the binding, its activation and its handlers, each gone while the input
 * in use is not a hand on the glass or the caller's `when` does not hold. */
export interface EdgeSwipe {
  readonly pan?: { x: AnimatedValue };
  readonly panActivation: PanActivation;
  readonly onPanStart?: () => void;
  readonly onPanEnd?: (e: PanEvent) => void;
}

export interface EdgePageOptions {
  /** How far the page travels between shut and open, in points: read as it settles, not bound. */
  extent: () => number;
  /** Where the page rests shut: at the `"origin"` (0 shut, `extent()` open: a drawer drawn out) or at the `"extent"`
   * (`extent()` shut, 0 open: a page put away). */
  shut: "origin" | "extent";
  /** Whether it is open: the page follows it. */
  open: () => boolean;
  /** A release decides the page open or shut. */
  setOpen: (open: boolean) => void;
  /** Whether the change the page is following is one that lands at once (a keystroke's): read, and so consumed, with
   * each change of `open`. */
  atOnce?: () => boolean;
  /** The page comes out of its rest, as the finger or the spring starts it. */
  onOut?: () => void;
  /** While `when` holds, Back shuts the page (`press`) and the predictive back gesture moves it as the finger goes,
   * `peek` of its way (the whole of it by default) before letting go; otherwise the listeners are gone. */
  back: { when: () => boolean; press: () => void; peek?: number };
  /** The spring a release and a change of `open` settle on: the app's structural one by default. */
  spring?: { stiffness: number; damping: number; mass: number };
  /** How far along its way (0 to 1) a release has to carry the page, with its flick, to complete the move it started:
   * opening from shut, shutting from open. Half by default; less makes a short drag enough. */
  threshold?: number;
}

export function createEdgePage(options: EdgePageOptions) {
  const { extent, shut, open, setOpen, atOnce, onOut, back, spring = structural, threshold = 0.5 } = options;
  /** 1 from left to right, -1 from right to left: `x` is `way() * position`. */
  const way = () => (rightToLeft() ? -1 : 1);
  const shutAt = () => (shut === "origin" ? 0 : extent());
  const openAt = () => (shut === "origin" ? extent() : 0);
  // The position along the layout's direction, in points, which drags and the back gesture drive on the UI thread.
  const x = createAnimatedValue(untracked(() => way() * shutAt()));
  /** `x` along the layout's direction, which the page's layers read: between `shutAt` and `openAt`, 0 to `extent()`. */
  const position = (): AnimatedNode => (rightToLeft() ? x.mul(-1) : x);

  // Whether it is out of its rest: open, moving or dragged.
  const out = signal(false);
  // Whether it rests open, no move, drag or back gesture under way: what lies under an opaque page needs nothing drawn.
  const resting = signal(false);
  const show = () => {
    resting.set(false);
    if (untracked(out)) return;
    out.set(true);
    onOut?.();
  };
  // The position it is moving to, so a settle from a drag is not restarted without its velocity.
  let target = untracked(shutAt);
  /** Moves the page to open or shut on its spring, from `velocity` (points a second along the layout's
   * direction), at once if `atOnce` or under reduced motion. Resolves once it rests. */
  const moveTo = (toOpen: boolean, velocity?: number, atOnce = false) => {
    const to = toOpen ? openAt() : shutAt();
    target = to;
    resting.set(false);
    if (toOpen) show();
    const settled = () => {
      if (target === shutAt()) out.set(false);
      else if (target === openAt()) resting.set(true);
    };
    if (atOnce || reduceMotion()) {
      x.set(way() * to);
      settled();
      return Promise.resolve();
    }
    return x.spring(way() * to, { ...spring, velocity: velocity === undefined ? undefined : way() * velocity }).then(settled);
  };
  effect(() => {
    const toOpen = open();
    const to = toOpen ? openAt() : shutAt();
    untracked(() => {
      const instant = atOnce?.() ?? false;
      if (to !== target) void moveTo(toOpen, undefined, instant);
    });
  });

  // A release picks the side the flick is heading for, from where the finger let go.
  const release = (e: PanEvent) => {
    const at = Math.max(0, Math.min(way() * (e.value?.x ?? 0), extent()));
    const velocity = way() * e.velocity.x;
    x.set(way() * at);
    const ahead = at + velocity * projection;
    // The share of the way toward open it lands at, and where it changes its mind: `threshold` past where it started.
    const opened = (shut === "origin" ? ahead : extent() - ahead) / extent();
    const toOpen = untracked(open) ? opened > 1 - threshold : opened > threshold;
    void moveTo(toOpen, velocity);
    setOpen(toOpen);
  };

  effect(() => {
    if (!back.when()) return;
    cleanup(BackHandler.on("press", () => (back.press(), true)));
    cleanup(
      BackHandler.on("progress", ({ phase, progress }) => {
        if (phase === "start") resting.set(false);
        if (phase === "start" || phase === "move") x.set(way() * (openAt() + (shutAt() - openAt()) * progress * (back.peek ?? 1)));
        else if (phase === "cancel") void moveTo(true);
      }),
    );
  });

  // One binding object, so a view's pan is the same while the finger moves.
  const bound = { x };
  /**
   * What a view spreads to drag the page: out (`opening`, from the page that lies over it, with `show` as the finger
   * starts) or away (from the page itself). A hand's on the glass only (`direct()`; nsh #5387: refusing a mouse in a
   * responder would track the drag in JS, not on the UI thread with `pan`, so the pan is gated here instead). With a
   * mouse or a trackpad the view has no pan at all, neither the binding nor its handlers (a release's velocity alone
   * would fling the page), so their drags select and scroll, in a narrow desktop window as anywhere. `when` narrows it
   * further.
   */
  const swipe = (opening: boolean, when: () => boolean = () => true): EdgeSwipe => {
    const active = () => direct() && when();
    return {
      get pan() {
        return active() ? bound : undefined;
      },
      get panActivation(): PanActivation {
        // Rightward in a left-to-right layout when `x` grows with the drag (to open from the origin, to shut from the extent).
        const rightward = opening === (shut === "origin");
        return { ...edgeSwipe, direction: rightward !== rightToLeft() ? "right" : "left" };
      },
      get onPanStart() {
        return active() ? (opening ? show : () => resting.set(false)) : undefined;
      },
      get onPanEnd() {
        return active() ? release : undefined;
      },
    };
  };

  return {
    way,
    position,
    /** Whether the page is out of its rest. */
    out: () => out(),
    /** Whether the page rests open: no move, drag or back gesture under way. */
    restsOpen: () => resting(),
    moveTo,
    swipe,
  };
}
