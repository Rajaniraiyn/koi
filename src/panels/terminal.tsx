// A shell on the workspace's machine (`host.openTerminal`), so a phone types into a desktop's shell. The shell
// outlives its view (the host keeps its output tail) and the app (the host keeps that tail and its folder, and the next
// launch's shell starts there below it); closing the panel ends it (`closed`).
import { cleanup, effect, signal, Text, untracked, View } from "nsh";
import { Button as Base, Terminal, type TerminalRef, Toggle } from "nsh/base";
import { Icon } from "../ui/glyph";
import { nameOf } from "../lib/path";
import { Button } from "../ui/button";
import { iconSize, small, smallHeight } from "../ui/scale";
import { ActionRow } from "../ui/action-row";
import { notify } from "../ui/toast";
import { messageOf } from "../lib/errors";
import { hardwareKeyboard } from "../lib/input";
import { z } from "zod";
import { persistedRecord } from "../lib/persisted";
import { definePanel, newPanelId, type PanelProps, type Where } from "./kind";
import { focusRing, press } from "../ui/states";
import * as icon from "../ui/icon";

type TerminalData = { kind: "terminal"; id: string };

const placeOf = (where: Where, panel: TerminalData) => `${where.host.id}\n${where.workspace}\n${panel.id}`;
/** The id of the host's terminal each panel shows, by place, chosen by the panel before its shell starts (so closing it
 * then ends it): what a panel shown again opens, here or in a later launch. */
const opened = persistedRecord("terminals", z.string(), 400);
/** The same, for a new session's draft: drafts end with the launch, so theirs is not kept. The session the draft
 * becomes takes it over (`carryDraft` keeps the panel's id, so its place). */
const drafted = new Map<string, string>();
/** Forgets which terminal each panel on a machine the user forgot showed (the machine kept their tails; it let them go). */
export const forgetTerminalPanelsOf = (hostId: string) => opened.forget((at) => at.startsWith(`${hostId}\n`));

/** What Ctrl and a key send: the control character (Ctrl+C is ETX), or the key itself when it has none. */
export function withControl(data: string): string {
  const [first, rest] = [data.slice(0, 1), data.slice(1)];
  if (/^[a-z]$/i.test(first)) return String.fromCharCode(first.toUpperCase().charCodeAt(0) & 0x1f) + rest;
  const special: Record<string, string> = { " ": "\x00", "@": "\x00", "[": "\x1b", "\\": "\x1c", "]": "\x1d", "^": "\x1e", _: "\x1f", "?": "\x7f" };
  return first in special ? special[first] + rest : data;
}

const keys = [
  { label: "Esc", data: "\x1b" },
  { label: "Tab", data: "\t" },
  { label: "Left", icon: icon.arrowLeft, data: "\x1b[D" },
  { label: "Up", icon: icon.arrowUp, data: "\x1b[A" },
  { label: "Down", icon: icon.arrowDown, data: "\x1b[B" },
  { label: "Right", icon: icon.arrowRight, data: "\x1b[C" },
];

/** A key bar key's least width: a control's, so a finger's target and a pointer's dense one. */
const keyWidth = "min-w-(--control)";

/** Lines kept above the screen. Set, not left to the view's default: what a view shows again is the host's tail replayed
 * (`host/terminals.ts`), so more than the tail holds only costs memory. */
const scrollback = 2000;

/** What the host keeps of a shell's output (`host/terminals.ts`): a view that missed more than this draws it again. */
const tailLength = 64 * 1024;

/** The least size worth telling a shell; a view measuring less is hidden, not small. */
const minimum = { cols: 2, rows: 2 };

/** A close or resize of a terminal that is gone already (or whose machine is) has nothing to report. */
const quietly = (request: Promise<unknown>) => void request.catch(() => {});

/** A write the shell refused: it has not read the last 4 MiB typed (`Pty.write`'s `ERR_INPUT_FULL`). A paired machine's
 * error comes as its message alone. */
const inputFull = (error: unknown) =>
  (typeof error === "object" && error !== null && "code" in error && error.code === "ERR_INPUT_FULL") || messageOf(error).includes("not reading its input");

const exitMessage = (code: number | null) => (code === null ? "The shell was ended" : code === 0 ? "The shell exited" : `The shell exited with code ${code}`);

export function TerminalPanel(props: PanelProps<TerminalData>) {
  const at = placeOf(props, props.panel);
  let view: TerminalRef | undefined;
  /** The terminal this view shows, once open. */
  const id = signal<string>();
  /** A panel new to its place, not one shown again or brought back by a launch: read before it is given a terminal. */
  const fresh = opened.loaded.then(() => !opened.get(at) && !drafted.has(at));
  const exit = signal<{ code: number | null }>();
  const failure = signal<string>();
  const control = signal(false);
  // The tab's name: the folder the shell says it is in (its whole path in the tooltip), else the title it sets.
  const folder = signal<string>();
  const title = signal<string>();
  // Shown again, the replayed output names it again: until then the tab keeps the name it had.
  let named = false;
  effect(() => {
    const path = folder();
    const name = path ? nameOf(path) : title();
    if (!name && !named) return;
    named = true;
    props.retitle(name, path);
  });
  let size: { cols: number; rows: number } | undefined;
  let starting = false;
  let live = true;
  let unsubscribe = () => {};

  // Shown, the shell's output goes to the view as it comes. Behind another tab (kept, or prewarmed) it is held, up to the
  // host's tail, and written as one chunk when the tab shows; a view squashed while hidden (`collapsed`) is drawn again
  // from the host's tail instead, and past the tail's length so is one that missed more than it holds.
  const shown = () => props.shown?.() ?? true;
  let pending = "";
  let missed = false;
  function output(data: string) {
    if (untracked(shown)) return view?.write(data);
    if (collapsed || missed) return;
    pending += data;
    if (pending.length > tailLength) [pending, missed] = ["", true];
  }
  effect(() => {
    if (!shown()) return;
    untracked(() => {
      const terminal = id();
      if (missed && terminal) {
        [pending, missed] = ["", false];
        view?.reset();
        return attach(terminal);
      }
      if (pending) view?.write(pending);
      pending = "";
    });
  });

  function attach(terminal: string) {
    unsubscribe();
    unsubscribe = props.host.terminalOutput(terminal, (event) => {
      if ("data" in event) output(event.data);
      else if ("folder" in event) folder.set(event.folder);
      // A shell that ended cleanly (`exit`, Ctrl+D) is done with: its panel closes. Otherwise the panel says how it ended.
      else if (event.exit === 0) props.close();
      else exit.set({ code: event.exit });
    });
  }

  async function start() {
    if (!size || starting) return;
    starting = true;
    failure.set(undefined);
    exit.set(undefined);
    try {
      const asked = size;
      await opened.loaded;
      // Gone meanwhile (hidden, moved, closed): a view shown again starts it.
      if (!live) return;
      // The panel's shell (running, or one to bring back below its output), else a new one.
      const terminal = opened.get(at) ?? drafted.get(at) ?? crypto.randomUUID();
      if (props.session) {
        opened.set(at, terminal);
        drafted.delete(at);
      } else drafted.set(at, terminal);
      // Told its session, so the shell's tail is archived with it.
      await props.host.openTerminal(props.workspace, asked.cols, asked.rows, terminal, props.session);
      if (!live) return;
      id.set(terminal);
      // Resized while it started.
      if (size !== asked) quietly(props.host.resizeTerminal(terminal, size.cols, size.rows));
      attach(terminal);
    } catch (error) {
      failure.set(messageOf(error));
    } finally {
      starting = false;
    }
  }

  // The same terminal again: a new shell below the last one's output.
  function restart() {
    id.set(undefined);
    unsubscribe();
    view?.reset();
    void start();
    view?.focus();
  }

  // The view measured nothing since it last drew the shell's screen whole (see `resized`).
  let collapsed = false;

  // The first size opens the panel's shell; later sizes resize it.
  function resized(cols: number, rows: number) {
    // A hidden or collapsed panel measures nothing (a hidden dock keeps its panels mounted): the shell keeps the last
    // good size (and never starts at none). The view does not: it redraws its screen at a cell, every row cut to its
    // first character and those above the cursor pushed into its scrollback, which a shell not told has no reason to
    // redraw. Shown again, the panel draws the shell's output anew from the host's tail, as a panel mounted again does.
    if (cols < minimum.cols || rows < minimum.rows) {
      collapsed = true;
      return;
    }
    const redraw = collapsed;
    collapsed = false;
    size = { cols, rows };
    const terminal = id();
    if (!terminal) return void start();
    quietly(props.host.resizeTerminal(terminal, cols, rows));
    if (!redraw) return;
    view?.reset();
    attach(terminal);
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
    void props.host.writeTerminal(terminal, data).catch((error) => inputFull(error) && notify("Paste too large for the terminal right now.", { tone: "error" }));
  }

  const press = (data: string) => {
    send(data);
    view?.focus();
  };

  let unfocusable = () => {};
  // Hidden, moved or shown elsewhere, the shell goes on (a closed panel's ends in `closed`).
  cleanup(() => {
    live = false;
    unsubscribe();
    unfocusable();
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
          // Desktops focus a new terminal; one shown again (or brought back) keeps the focus where it is, unless asked (Mod+`).
          void fresh.then((isNew) => {
            if (isNew && live && untracked(hardwareKeyboard)) ref.focus();
          });
          unfocusable();
          unfocusable = props.focusable(() => ref.focus());
        }}
        testID="terminal"
        scrollback={scrollback}
        accessibilityLabel="Terminal"
        sendComposing={!hardwareKeyboard()}
        cursorClass={exit() ? "bg-transparent" : "bg-foreground/60"}
        onData={({ data }) => send(data)}
        onResize={({ cols, rows }) => resized(cols, rows)}
        onTitleChange={(event) => title.set(event.title.trim() || undefined)}
        class="flex-1 bg-background pl-2 pt-1"
      />
      <If when={ended()}>
        {(state) => (
          // Why the shell ended reads whole (a start's failure carries its reason): the action goes under it in a narrow dock.
          <ActionRow
            class={`${smallHeight} justify-center border-t-(length:--hairline) border-border py-1 pl-3 pr-1`}
            actions={<Button variant="ghost" size="chip" icon={icon.refresh} label={state().action} onPress={restart} />}
          >
            <View class="flex-row items-center gap-2">
              <If when={state().icon}>
                <Icon icon={icon.warning} size={iconSize.inline} class="text-destructive" />
              </If>
              <Text class="min-w-0 shrink text-xs text-muted-foreground">{state().message}</Text>
            </View>
          </ActionRow>
        )}
      </If>
      <If when={!hardwareKeyboard()}>
        <View class="flex-row items-center gap-1 border-t-(length:--hairline) border-border bg-raised px-2 py-1">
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
            class={`group ${small} ${keyWidth} items-center justify-center rounded-(--radius-control) px-2 aria-pressed:bg-primary ${focusRing}`}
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

function Key(props: { label: string; icon?: string; onPress: () => void }) {
  return (
    <Base
      onPress={props.onPress}
      accessibilityLabel={props.label}
      class={`${small} ${keyWidth} items-center justify-center rounded-(--radius-control) px-2 ${press.give} ${press.fill()} ${focusRing}`}
    >
      <If when={props.icon} else={<Text class="text-sm text-foreground">{props.label}</Text>}>
        {(icon) => <Icon icon={icon()} size={iconSize.control} class="text-foreground" />}
      </If>
    </Base>
  );
}

export const terminalPanel = definePanel<TerminalData>({
  kind: "terminal",
  name: "Terminal",
  icon: icon.terminal,
  id: (panel) => panel.id,
  data: z.object({ kind: z.literal("terminal"), id: z.string() }),
  Content: TerminalPanel,
  closed: (panel, where) => {
    const at = placeOf(where, panel);
    void opened.loaded.then(() => {
      const terminal = opened.get(at) ?? drafted.get(at);
      opened.set(at, undefined);
      drafted.delete(at);
      if (terminal) quietly(where.host.closeTerminal(terminal));
    });
  },
  tile: {
    hint: (where) => (where.host.connection ? `A shell on ${where.host.name}` : `A shell in ${nameOf(where.workspace)}`),
    shortcut: "koi::ShowTerminal",
    panel: () => ({ kind: "terminal", id: newPanelId() }),
  },
});
