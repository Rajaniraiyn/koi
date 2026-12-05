// Transient notices ("Copied"): nsh's `ToastManager` keeps them and times them
// out, `ToastStack` lays them out (and moves them) at the window's top, each a
// `Toast` the screen reader reads. `notify(text)` shows one; `<Toasts />` is mounted once.
import { cleanup, Overlay, signal, Text, token, windowSize } from "nsh";
import { Toast, ToastManager, ToastStack } from "nsh/base";
import { Icon } from "nsh-icon";
import { Check } from "nsh-icon-lucide";
import { iconSize } from "./scale";

const manager = new ToastManager();
const entries = signal(manager.visible(3));
let paused = false;
let timer: ReturnType<typeof setInterval> | undefined;
let next = 0;

function tick() {
  manager.advance(paused);
  entries.set(manager.visible(3));
  if (manager.isEmpty() && timer) {
    clearInterval(timer);
    timer = undefined;
  }
}

/** Shows `text` for two seconds. */
export function notify(text: string) {
  manager.push(`toast-${next++}`, text, { timeout: 2000 });
  entries.set(manager.visible(3));
  timer ??= setInterval(tick, 50);
}

export function Toasts() {
  cleanup(() => timer && clearInterval(timer));
  return (
    // Over the top of the window, under its title bar, clear of the composer; only as wide as the toasts.
    <If when={entries().length}>
    <Overlay class="top-16 w-(--drawer-width)" style={{ left: Math.max(token("pane-inset"), (windowSize().width - token("drawer-width")) / 2) }}>
      <ToastStack
        placement="topCenter"
        class="w-full"
        onExpandedChange={({ expanded }) => (paused = expanded)}
        onCancel={() => {
          const newest = entries().at(-1);
          if (newest) manager.dismiss(newest.id);
          tick();
        }}
      >
        <Each of={entries()} key={(entry) => entry.id}>
          {(entry) => (
            <Toast
              transitionStatus={entry().status}
              accessibilityLabel={String(entry().value)}
              onDismissRequest={() => (manager.dismiss(entry().id), tick())}
              swipeDirection="up"
              class="flex-row items-center gap-2 rounded-(--radius) border border-border bg-popover px-3.5 py-2.5 shadow-lg"
            >
              <Icon icon={Check} size={iconSize.small} class="text-up" />
              <Text class="text-sm text-popover-foreground">{String(entry().value)}</Text>
            </Toast>
          )}
        </Each>
      </ToastStack>
    </Overlay>
    </If>
  );
}
