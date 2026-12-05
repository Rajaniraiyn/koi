// Transient notices ("Copied"): nsh's `ToastManager` keeps them and times them
// out, `ToastStack` lays them out (and moves them), each a `Toast` the screen
// reader reads. `notify(text)` shows one, a check beside it, for two seconds;
// `notify(text, { tone: "error" })` an alert in the destructive color, for five,
// long enough to read why. `<Toasts />` is mounted once.
//
// Where: at the top, below the safe area, centred on the main pane (beside a
// docked sidebar, not over it), as macOS's and iOS's banners drop; on an Android
// phone a snackbar at the bottom above the composer and the keyboard, as
// Material's. A terminal shows the newest on its status line.
import { cleanup, keyboardFrame, Overlay, platform, safeArea, signal, Text, token, windowSize } from "nsh";
import { Toast, ToastManager, ToastStack } from "nsh/base";
import { Icon } from "nsh-icon";
import { AlertCircle, Check } from "nsh-icon-lucide";
import { phone, sidebarDocked, sidebarWidth } from "../nav";
import { iconSize } from "./scale";

export type Tone = "error";
type Notice = { text: string; tone?: Tone };

/** How long each tone shows, in milliseconds. */
export const toastTimeout: Record<Tone | "done", number> = { done: 2000, error: 5000 };

const manager = new ToastManager();
const entries = signal(manager.visible(3));
/** Each toast's text and tone, by its id. */
const notices = new Map<string, Notice>();
let paused = false;
let timer: ReturnType<typeof setInterval> | undefined;
let next = 0;

function tick() {
  manager.advance(paused);
  entries.set(manager.visible(3));
  const mounted = new Set(manager.entries().map((entry) => entry.id));
  for (const id of notices.keys()) if (!mounted.has(id)) notices.delete(id);
  if (manager.isEmpty() && timer) {
    clearInterval(timer);
    timer = undefined;
  }
}

/** Shows `text` for two seconds; an error (`tone: "error"`) for five. */
export function notify(text: string, options?: { tone?: Tone }) {
  const id = `toast-${next++}`;
  const tone = options?.tone;
  notices.set(id, { text, tone });
  manager.push(id, text, { timeout: toastTimeout[tone ?? "done"] });
  entries.set(manager.visible(3));
  timer ??= setInterval(tick, 50);
}

/** A bottom snackbar, Material's: Android phones. Elsewhere a banner from the top. */
const snackbar = phone && platform.os === "android";

/** How far over the window's bottom edge a phone's composer reaches: its two rows of touch targets and their insets. */
const composerHeight = () => 2 * token("control-touch") + 4 * token("pane-inset");

/** The main pane's left edge and width: right of the sidebar while it is docked beside it, else the window's. */
function pane() {
  const width = windowSize().width;
  const left = !phone && sidebarDocked() ? sidebarWidth() : 0;
  return { left, width: width - left };
}

/** Where the stack goes: centred on the pane, as wide as a drawer at most (a phone's width less its insets); at the top two controls down, clear of a title bar. */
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
          onExpandedChange={({ expanded }) => (paused = expanded)}
          onCancel={() => {
            const newest = entries().at(-1);
            if (newest) manager.dismiss(newest.id);
            tick();
          }}
        >
          <Each of={entries()} key={(entry) => entry.id}>
            {(entry) => {
              const notice = () => notices.get(entry().id) ?? { text: String(entry().value) };
              const error = () => notice().tone === "error";
              return (
                <Toast
                  transitionStatus={entry().status}
                  accessibilityLabel={notice().text}
                  onDismissRequest={() => (manager.dismiss(entry().id), tick())}
                  swipeDirection={snackbar ? "down" : "up"}
                  class="flex-row items-center gap-2 rounded-(--radius) border border-border bg-popover px-3.5 py-2.5 shadow-lg"
                >
                  <Icon icon={error() ? AlertCircle : Check} size={iconSize.small} label={error() ? "Error" : undefined} class={error() ? "text-destructive" : "text-up"} />
                  <Text class="shrink text-sm text-popover-foreground">{notice().text}</Text>
                </Toast>
              );
            }}
          </Each>
        </ToastStack>
      </Overlay>
    </If>
  );
}
