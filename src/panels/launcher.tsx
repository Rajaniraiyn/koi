// What an empty dock or a new tab offers to open, as T3 Code's empty right
// panel: a tile for each kind of panel (its icon, its name, a line of what it
// shows, its shortcut where it has one), then the session's subagents and the
// files its tools touched, each opening its panel. Only what can open here is
// offered: no plan or subagents without a session (or before the agent made
// any), no browser in a terminal, which shows no web pages; a terminal opens
// on the workspace's machine, so a phone has one too. A grid where there is
// room, a list where it is narrow (a phone, a slim dock). The keyboard moves
// through it with Tab or the arrows, the focus ring on the tile it is on;
// Browser asks for an address in place.
import { isToolUIPart } from "ai";
import { keymap, Scroll, signal, Text, View, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Icon } from "nsh-icon";
import { Bot, FileDiff, FilePen, FileText, FolderTree, Globe, ListTodo, SquareTerminal } from "nsh-icon-lucide";
import { keys } from "../components/command-palette";
import { latestPlan, progressOf } from "../components/todos";
import { changesOf, resolvePath, runFacts, runLive, shortPath, subagentStates } from "../components/tool";
import type { Host } from "../host";
import { type AgentMessage, subagentsIn } from "../host/messages";
import { folderOf, nameOf } from "../links";
import { phone } from "../nav";
import { focusRing } from "../ui/focus-ring";
import { terminal } from "../ui/glyph";
import { Input } from "../ui/input";
import { controlHeight, iconSize } from "../ui/scale";
import { newPanelId, type Panel } from ".";

/** The launcher's width from which its tiles are a grid, and from which a row of the grid holds three. */
const gridWidth = { two: 400, three: 640 };
/** How many recently touched files it lists. */
const recentLimit = 6;

/** A tile: what it opens and how it says so. */
type Tile = { id: string; title: string; hint: string; icon: string; shortcut?: string; open: () => void };

/** The files the session's tools touched, newest first: what they read and what they changed (`changed`). */
export function recentFiles(messages: AgentMessage[], workspace: string, limit = recentLimit) {
  const files = new Map<string, boolean>();
  for (const message of [...messages].reverse()) {
    for (const part of [...message.parts].reverse()) {
      const changed = isToolUIPart(part) ? changesOf(part).map((change) => change.path) : [];
      const read = part.type === "tool-read" && part.input?.file_path ? [part.input.file_path] : [];
      for (const [path, edited] of [...changed.map((each) => [each, true] as const), ...read.map((each) => [each, false] as const)]) {
        if (!path) continue;
        const full = resolvePath(path, workspace);
        files.set(full, (files.get(full) ?? false) || edited);
        if (files.size >= limit) return [...files].map(([path, edited]) => ({ path, changed: edited }));
      }
    }
  }
  return [...files].map(([path, edited]) => ({ path, changed: edited }));
}

export function Launcher(props: { host: Host; workspace: string; session?: string; onOpen: (panel: Panel) => void }) {
  const width = signal(0);
  const columns = () => (phone || width() < gridWidth.two ? 1 : width() < gridWidth.three ? 2 : 3);
  /** The session's chat, while the machine lists the session. */
  const chat = () => (props.session && props.host.sessions().some((session) => session.id === props.session) ? props.host.chat(props.session) : undefined);
  const plan = () => {
    const messages = chat()?.messages;
    return messages && latestPlan(messages);
  };
  const subagents = () => {
    const session = props.session;
    const messages = chat()?.messages ?? [];
    if (!session) return [];
    return messages.flatMap((message) => (message.role === "assistant" ? subagentsIn(message) : [])).reverse().map((run) => ({
      run,
      facts: runFacts(run, runLive({ host: props.host, session }, run), Date.now(), props.workspace),
    }));
  };
  const recent = () => recentFiles(chat()?.messages ?? [], props.workspace);
  /** A file's folder as its row says it: from the workspace, none for the workspace's own. */
  const folderIn = (path: string) => {
    const folder = folderOf(path);
    return folder === props.workspace.replace(/\/$/, "") ? undefined : shortPath(folder, props.workspace);
  };

  /** Browser's address field, while it asks for one. */
  const asking = signal(false);
  const address = signal("");
  let field: { focus(): void } | undefined;
  const askAddress = () => {
    asking.set(true);
    queueMicrotask(() => field?.focus());
  };
  const browse = () => {
    const url = address().trim();
    if (!url) return;
    props.onOpen({ kind: "browser", url, id: newPanelId() });
    address.set("");
    asking.set(false);
  };

  const tiles = (): Tile[] => {
    const shown = plan();
    return [
      { id: "changes", title: "Changes", hint: "What git sees uncommitted, as a diff", icon: FileDiff, shortcut: keys.changes, open: () => props.onOpen({ kind: "changes" }) },
      { id: "files", title: "Files", hint: "The workspace's files, as a tree", icon: FolderTree, open: () => props.onOpen({ kind: "files" }) },
      {
        id: "terminal",
        title: "Terminal",
        hint: props.host.connection ? `A shell on ${props.host.name}` : `A shell in ${nameOf(props.workspace)}`,
        icon: SquareTerminal,
        shortcut: keys.terminal,
        open: () => props.onOpen({ kind: "terminal", id: newPanelId() }),
      },
      ...(terminal ? [] : [{ id: "browser", title: "Browser", hint: "A dev server's page, or any address", icon: Globe, open: askAddress }]),
      ...(shown ? [{ id: "plan", title: "Plan", hint: `${progressOf(shown.todos).done} of ${shown.todos.length} steps done`, icon: ListTodo, open: () => props.onOpen({ kind: "plan" }) }] : []),
    ];
  };

  // The arrows move between the tiles and rows, in reading order; Up and Down a row of the grid at a time.
  const stops: (ViewRef | undefined)[] = [];
  let focused = -1;
  const step = (key: string) => {
    const across = columns();
    const by: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: across, ArrowUp: -across };
    const move = by[key];
    if (!move || focused < 0) return;
    const count = stops.filter(Boolean).length;
    const next = focused + move;
    stops[Math.max(0, Math.min(count - 1, next))]?.focus();
  };
  /** Where the focus is among them, from the view around each. */
  const focusOf = (index: number) => ({ onFocusIn: () => (focused = index), onFocusOut: () => focused === index && (focused = -1) });
  /** The rows' places after the tiles. */
  const subagentAt = (index: number) => tiles().length + index;
  const recentAt = (index: number) => tiles().length + subagents().length + index;

  return (
    <Scroll accessibilityLabel="Launcher" class="flex-1 bg-background" contentClass="gap-5 p-4">
      <View onLayout={({ bounds }) => width.set(bounds.size.width)} onKeyDown={(event) => step(event.key)} class="gap-5">
        <View class="flex-row flex-wrap gap-2">
          <Each of={tiles()} key={(tile) => tile.id}>
            {(tile, index) => (
              <View {...focusOf(index())} style={columns() === 1 ? { width: "100%" } : { width: `${100 / columns() - 2}%`, flexGrow: 1 }}>
                <Button
                  ref={(node) => (stops[index()] = node)}
                  accessibilityLabel={tile().title}
                  accessibilityHint={tile().hint}
                  onPress={tile().open}
                  class={`flex-1 rounded-(--radius) border border-border bg-card hover:bg-hover active:bg-selected ${focusRing} ${columns() === 1 ? `${controlHeight} flex-row items-center gap-3 px-3 py-2` : "gap-2 p-3"}`}
                >
                  <View class="flex-row items-center gap-2">
                    <View class="size-7 items-center justify-center rounded-(--radius-control) bg-muted">
                      <Icon icon={tile().icon} size={iconSize.base} class="text-foreground" />
                    </View>
                    <If when={columns() > 1}>
                      <View class="flex-1" />
                      <If when={tile().shortcut}>{(shortcut) => <Text class="text-xs text-faint">{keymap.label(shortcut())}</Text>}</If>
                    </If>
                  </View>
                  <View class={columns() === 1 ? "flex-1 gap-0.5" : "gap-0.5"}>
                    <Text class="text-sm font-medium text-foreground">{tile().title}</Text>
                    <Text class="line-clamp-2 text-xs text-muted-foreground">{tile().hint}</Text>
                  </View>
                  <If when={columns() === 1 ? tile().shortcut : undefined}>{(shortcut) => <Text class="text-xs text-faint">{keymap.label(shortcut())}</Text>}</If>
                </Button>
              </View>
            )}
          </Each>
        </View>

        <If when={asking()}>
          <View class="flex-row items-center gap-2">
            <Icon icon={Globe} size={iconSize.base} class="text-muted-foreground" />
            <Input
              ref={(node) => (field = node)}
              value={address()}
              onChange={({ value }) => address.set(value)}
              onSubmit={browse}
              onBlur={() => !address().trim() && asking.set(false)}
              placeholder="localhost:3000, or any address"
              accessibilityLabel="Address"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="go"
              class="flex-1"
            />
          </View>
        </If>

        <If when={subagents().length}>
          <Section title="Subagents">
            <Each of={subagents()} key={(each) => each.run.toolCallId}>
              {(each, index) => (
                <Row
                  {...focusOf(subagentAt(index()))}
                  ref={(node) => (stops[subagentAt(index())] = node)}
                  icon={Bot}
                  title={each().facts.name}
                  detail={subagentStates[each().facts.status]}
                  onPress={() => props.onOpen({ kind: "subagent", toolCallId: each().run.toolCallId })}
                />
              )}
            </Each>
          </Section>
        </If>

        <If when={recent().length}>
          <Section title="Recent files">
            <Each of={recent()} key={(file) => file.path}>
              {(file, index) => (
                <Row
                  {...focusOf(recentAt(index()))}
                  ref={(node) => (stops[recentAt(index())] = node)}
                  icon={file().changed ? FilePen : FileText}
                  title={nameOf(file().path)}
                  detail={folderIn(file().path)}
                  onPress={() => props.onOpen({ kind: "file", path: file().path })}
                />
              )}
            </Each>
          </Section>
        </If>
      </View>
    </Scroll>
  );
}

const Section = (props: { title: string; children: JSX.Element }) => (
  <View class="gap-1">
    <Text class="px-1 text-xs font-medium text-muted-foreground">{props.title}</Text>
    {props.children}
  </View>
);

function Row(props: { ref: (node: ViewRef) => void; onFocusIn: () => void; onFocusOut: () => void; icon: string; title: string; detail?: string; onPress: () => void }) {
  return (
    <View onFocusIn={props.onFocusIn} onFocusOut={props.onFocusOut}>
      <Button
        ref={props.ref}
        accessibilityLabel={props.detail ? `${props.title}, ${props.detail}` : props.title}
        onPress={props.onPress}
        class={`${controlHeight} flex-row items-center gap-2 rounded-(--radius-control) px-2 hover:bg-hover active:bg-selected ${focusRing}`}
      >
        <Icon icon={props.icon} size={iconSize.small} class="text-muted-foreground" />
        <Text class="line-clamp-1 shrink text-sm text-foreground">{props.title}</Text>
        <If when={props.detail}>{(detail) => <Text class="line-clamp-1 flex-1 text-xs text-muted-foreground">{detail()}</Text>}</If>
      </Button>
    </View>
  );
}
