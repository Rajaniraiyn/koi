import { cleanup, keyboardFrame, Overlay, safeArea, signal, Text, token, windowSize } from "nsh";
import { Toast, ToastManager, ToastStack } from "nsh/base";
import { Icon } from "./glyph";
import { AlertCircle, Check } from "nsh-icon-lucide";
import { sidebarDocked, sidebarWidth } from "./sidebar-layout";
import { Surface } from "./material";
import { controlHeight, iconSize } from "./scale";
import { paced } from "./motion";
import { type } from "./type";
import { conventions } from "../lib/traits";

type Tone = "error";

const toastTimeout: Record<Tone | "done", number> = { done: 2000, error: 5000 };

const manager = new ToastManager();
const entries = signal(manager.visible(3));
let paused = false;
let timer: ReturnType<typeof setInterval> | undefined;
let next = 0;

const show = () => entries.set(manager.visible(3));

function tick() {
  if (manager.advance(paused).changed) show();
  if (manager.isEmpty() && timer) {
    clearInterval(timer);
    timer = undefined;
  }
}

/** Shows `text` for two seconds; an error for five. */
export function notify(text: string, options?: { tone?: Tone }) {
  // The id carries the tone: the manager keeps only the text.
  const tone = options?.tone ?? "done";
  manager.push(`${tone}-${next++}`, text, { timeout: toastTimeout[tone] });
  show();
  timer ??= setInterval(tick, 50);
}

// Where the OS shows notices from the bottom (Android's snackbar), they rise there; elsewhere a banner from the top.
const snackbar = conventions.toast === "bottom";

/** The docked composer's resting height (its field and its controls' row, in the pane's margins), which a snackbar
 * rises above; `--control` follows the input, so it is a finger's after a touch. */
const composerHeight = () => 2 * token("control") + 4 * token("pane-inset");

function pane() {
  const width = windowSize().width;
  const left = sidebarDocked() ? sidebarWidth() : 0;
  return { left, width: width - left };
}

/** Centred on the pane, at most a drawer wide; at the top, two controls down to clear a title bar. */
function place() {
  const inset = token("pane-inset");
  const { left, width } = pane();
  const wide = Math.min(token("drawer-width"), width - 2 * inset);
  const x = left + Math.max(inset, (width - wide) / 2);
  return snackbar
    ? { left: x, width: wide, bottom: safeArea().bottom + keyboardFrame().height + composerHeight() }
    : { left: x, width: wide, top: safeArea().top + 2 * token("control") };
}

export function Toasts() {
  cleanup(() => timer && clearInterval(timer));
  return (
    <If when={entries().length}>
      <Overlay style={place()}>
        <ToastStack
          placement={snackbar ? "bottomCenter" : "topCenter"}
          class="w-full"
          // Android uses this prop for system Back as well. A timed snackbar must not take Back from a page.
          closeOnEscape={!snackbar}
          onExpandedChange={({ expanded }) => (paused = expanded)}
          onCancel={() => {
            const newest = entries().at(-1);
            if (newest) manager.dismiss(newest.id);
            show();
          }}
        >
          <Each of={entries()} key={(entry) => entry.id}>
            {(entry) => {
              const text = () => String(entry().value);
              const error = () => entry().id.startsWith("error-");
              return (
                <Toast
                  transitionStatus={entry().status}
                  accessibilityLabel={text()}
                  onDismissRequest={() => (manager.dismiss(entry().id), show())}
                  swipeDirection={snackbar ? "down" : "up"}
                  // It comes from the edge it lives on and is swiped back to (Emil Kowalski: a toast enters and leaves
                  // the same way, so the swipe feels like where it belongs), eased out over `paced.morph`; it leaves
                  // faster, fading as it shrinks a little. The stack moves the others on nsh's critically damped
                  // springs. Under the finger it follows 1:1 (`swipingClass`); reduced motion shows and hides it at once.
                  class={`w-full transition ${paced.morph} ease-out motion-reduce:transition-none`}
                  startingClass={snackbar ? "opacity-0 translate-y-4" : "opacity-0 -translate-y-4"}
                  endingClass={`opacity-0 scale-95 ${paced.state}`}
                  swipingClass="transition-none"
                >
                  <Surface kind="popover" class={`${controlHeight} flex-row items-center gap-2 rounded-(--radius) px-(--space-inset) py-2`}>
                    <Icon icon={error() ? AlertCircle : Check} size={iconSize.inline} label={error() ? "Error" : undefined} class={error() ? "text-destructive" : "text-up"} />
                    <Text class={`shrink ${type.label} text-popover-foreground`}>{text()}</Text>
                  </Surface>
                </Toast>
              );
            }}
          </Each>
        </ToastStack>
      </Overlay>
    </If>
  );
}
