// A shell in the workspace, on its machine, as T3 Code's
// terminal drawer: nsh's `Terminal` (its own emulator, drawn with the
// platform's text) fed by the host's terminal (`host.openTerminal`: a
// pseudo-terminal there, `terminal/pty.ts`), so a phone or another machine
// types into a desktop's shell as that desktop does. The shell outlives its
// view: the dock moving the panel, another workspace shown, a phone's page
// closed; the host keeps the tail of its output and draws it again when the
// panel shows. Closing the panel ends it (`closed`).
//
// The shell's title names the tab. Once it exits, a bar says how and Restart
// (or Return) starts another. On touch screens a key bar gives the keys a
// phone's keyboard lacks: Esc, Tab, Ctrl (held for the next key) and the
// arrows. The desktops focus a new terminal, as T3 Code's does.
import { cleanup, signal, Text, View } from "nsh";
import { Button as Base, Terminal, type TerminalRef, Toggle } from "nsh/base";
import { Icon } from "nsh-icon";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, RotateCw, SquareTerminal, TriangleAlert } from "nsh-icon-lucide";
import { nameOf } from "../app/links";
import { Button } from "../ui/button";
import { focusRing } from "../ui/focus-ring";
import { iconSize, small } from "../ui/scale";
import { messageOf } from "../lib/errors";
import { touch } from "../lib/platform";
import { definePanel, newPanelId, type PanelProps, type Where } from "./kind";

/** A shell in the workspace, on its machine. */
export type TerminalData = { kind: "terminal"; id: string };

/** A panel's place among every shell: its host, workspace and id. */
const placeOf = (where: Where, panel: TerminalData) => `${where.host.name}\n${where.workspace}\n${panel.id}`;
/** The host's terminal each panel shows, by its place: what a panel shown again attaches to. */
const opened = new Map<string, string>();
/** Panels closed before their shell started: the shell ends as it starts. */
const closedEarly = new Set<string>();

/** What Ctrl and a key send: the key's control character (Ctrl+C is ETX), or the key as it is when it has none. */
export function withControl(data: string): string {
  const [first, rest] = [data.slice(0, 1), data.slice(1)];
  if (/^[a-z]$/i.test(first)) return String.fromCharCode(first.toUpperCase().charCodeAt(0) & 0x1f) + rest;
  const special: Record<string, string> = { " ": "\x00", "@": "\x00", "[": "\x1b", "\\": "\x1c", "]": "\x1d", "^": "\x1e", _: "\x1f", "?": "\x7f" };
  return first in special ? special[first] + rest : data;
}

/** The key bar's keys and what each sends (the arrows as a terminal's cursor keys). */
const keys = [
  { label: "Esc", data: "\x1b" },
  { label: "Tab", data: "\t" },
  { label: "Left", icon: ArrowLeft, data: "\x1b[D" },
  { label: "Up", icon: ArrowUp, data: "\x1b[A" },
  { label: "Down", icon: ArrowDown, data: "\x1b[B" },
  { label: "Right", icon: ArrowRight, data: "\x1b[C" },
];

/** How the shell ended, as the bar says it. */
const exitMessage = (code: number | null) => (code === null ? "The shell was ended" : code === 0 ? "The shell exited" : `The shell exited with code ${code}`);

export function TerminalPanel(props: PanelProps<TerminalData>) {
  const at = placeOf(props, props.panel);
  let view: TerminalRef | undefined;
  /** The host's terminal, once started. */
  const id = signal(opened.get(at));
  const exit = signal<{ code: number | null }>();
  const failure = signal<string>();
  /** Ctrl is held for the next key (the key bar's). */
  const control = signal(false);
  let size: { cols: number; rows: number } | undefined;
  let starting = false;
  let live = true;
  let unsubscribe = () => {};


  /** Draws the terminal's output (the tail the host kept, then what it writes) until its exit. */
  function attach(terminal: string) {
    unsubscribe();
    unsubscribe = props.host.terminalOutput(terminal, (event) => {
      if ("data" in event) view?.write(event.data);
      else exit.set({ code: event.exit });
    });
  }

  /** Starts a shell the size the terminal is. */
  async function start() {
    if (!size || starting) return;
    starting = true;
    failure.set(undefined);
    exit.set(undefined);
    try {
      const asked = size;
      const terminal = await props.host.openTerminal(props.workspace, asked.cols, asked.rows);
      // The panel closed while it started: nothing shows it.
      if (closedEarly.delete(at)) return void props.host.closeTerminal(terminal).catch(() => {});
      opened.set(at, terminal);
      id.set(terminal);
      // Resized while it started.
      if (size !== asked) void props.host.resizeTerminal(terminal, size.cols, size.rows).catch(() => {});
      if (live) attach(terminal);
    } catch (error) {
      failure.set(messageOf(error));
    } finally {
      starting = false;
    }
  }

  function restart() {
    const ended = id();
    if (ended) void props.host.closeTerminal(ended).catch(() => {});
    opened.delete(at);
    id.set(undefined);
    unsubscribe();
    view?.reset();
    void start();
    view?.focus();
  }

  /** The first size starts the shell, or draws the one the panel had again; each later one resizes it. */
  function resized(cols: number, rows: number) {
    const first = !size;
    size = { cols, rows };
    const terminal = id();
    if (!terminal) return void start();
    void props.host.resizeTerminal(terminal, cols, rows).catch(() => {});
    if (first) attach(terminal);
  }

  function send(data: string) {
    const terminal = id();
    if (exit() || failure()) {
      if (data === "\r") restart();
      return;
    }
    if (!terminal) return;
    if (control()) {
      control.set(false);
      data = withControl(data);
    }
    void props.host.writeTerminal(terminal, data).catch(() => {});
  }

  /** A key bar's key: sent, and the keyboard kept up. */
  const press = (data: string) => {
    send(data);
    view?.focus();
  };

  // Hidden, moved or shown elsewhere, the shell goes on (a closed panel's ends in `closed`).
  cleanup(() => {
    live = false;
    unsubscribe();
  });

  const ended = () => {
    const reason = failure();
    if (reason) return { icon: true, message: `Couldn't start a shell: ${reason}`, action: "Try again" };
    const exited = exit();
    return exited && { icon: false, message: exitMessage(exited.code), action: "Restart" };
  };

  return (
    <View class="flex-1 bg-background">
      <Terminal
        ref={(ref) => {
          view = ref;
          // A new terminal takes the keys at once on the desktops; one shown again leaves them where they are.
          if (!touch && !id()) ref.focus();
        }}
        accessibilityLabel="Terminal"
        sendComposing={touch}
        cursorClass={exit() ? "bg-transparent" : "bg-foreground/60"}
        onData={({ data }) => send(data)}
        onResize={({ cols, rows }) => resized(cols, rows)}
        onTitleChange={({ title }) => props.retitle(title.trim() || undefined)}
        class="flex-1 bg-background pl-2 pt-1"
      />
      <If when={ended()}>
        {(state) => (
          <View class={`${small} flex-row items-center gap-2 border-t border-border pl-3 pr-1`}>
            <If when={state().icon}>
              <Icon icon={TriangleAlert} size={iconSize.small} class="text-destructive" />
            </If>
            <Text class="line-clamp-1 flex-1 text-xs text-muted-foreground">{state().message}</Text>
            <Button variant="ghost" icon={RotateCw} label={state().action} onPress={restart} class="h-(--control-xs) min-h-0 px-2" />
          </View>
        )}
      </If>
      <If when={touch}>
        <View class="flex-row items-center gap-1 border-t border-border bg-raised px-2 py-1">
          <Each of={keys.slice(0, 2)} key={(each) => each.label}>
            {(each) => <Key label={each().label} onPress={() => press(each().data)} />}
          </Each>
          <Toggle
            pressed={control()}
            onChange={({ pressed }) => {
              control.set(pressed);
              view?.focus();
            }}
            accessibilityLabel="Control, for the next key"
            class={`group ${small} min-w-11 items-center justify-center rounded-(--radius-control) px-2 aria-pressed:bg-primary ${focusRing}`}
          >
            <Text class="text-sm text-foreground group-aria-pressed:text-primary-foreground">Ctrl</Text>
          </Toggle>
          <View class="flex-1" />
          <Each of={keys.slice(2)} key={(each) => each.label}>
            {(each) => <Key label={each().label} icon={each().icon} onPress={() => press(each().data)} />}
          </Each>
        </View>
      </If>
    </View>
  );
}

/** A key of the key bar: its name, or its arrow. */
function Key(props: { label: string; icon?: string; onPress: () => void }) {
  return (
    <Base
      onPress={props.onPress}
      accessibilityLabel={props.label}
      class={`${small} min-w-11 items-center justify-center rounded-(--radius-control) px-2 active:bg-selected ${focusRing}`}
    >
      <If when={props.icon} else={<Text class="text-sm text-foreground">{props.label}</Text>}>
        {(icon) => <Icon icon={icon()} size={iconSize.base} class="text-foreground" />}
      </If>
    </Base>
  );
}

export const terminalPanel = definePanel<TerminalData>({
  kind: "terminal",
  name: "Terminal",
  icon: SquareTerminal,
  id: (panel) => panel.id,
  side: "bottom",
  Content: TerminalPanel,
  closed: (panel, where) => {
    const at = placeOf(where, panel);
    const terminal = opened.get(at);
    opened.delete(at);
    if (terminal) void where.host.closeTerminal(terminal).catch(() => {});
    else closedEarly.add(at);
  },
  // A shell runs on the workspace's machine, so a phone has one too.
  tile: {
    hint: (where) => (where.host.connection ? `A shell on ${where.host.name}` : `A shell in ${nameOf(where.workspace)}`),
    shortcut: "terminal",
    panel: () => ({ kind: "terminal", id: newPanelId() }),
  },
});
