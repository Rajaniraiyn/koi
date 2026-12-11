import { computed, effect, Scroll, signal, Text, token, untracked, View } from "nsh";
import { Empty } from "../ui/empty";
import { ownWidths } from "../ui/space";
import { Button as Pressable, DiffView, type DiffFile, type DiffLineRange, type DiffStats, type DiffViewRef, ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { Icon } from "../ui/glyph";
import { useChatLease } from "../conversation/scope";
import { busy as turnBusy, type ChangedFile, type Changes } from "../host";
import type { JSX } from "nsh/jsx-runtime";
import { patchFiles } from "../host/files";
import { queries } from "../host/queries";
import type { AgentMessage, AgentPart } from "../host/messages";
import { folderOf, nameOf, normalize, shortPath } from "../lib/path";
import { display } from "../theme/preferences";
import { Button, IconButton } from "../ui/button";
import { iconSize, small, tiny } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { messageOf } from "../lib/errors";
import { z } from "zod";
import { freezeWhileHidden } from "../lib/freeze";
import { definePanel, type PanelProps } from "./kind";
import { type Memory, panelView } from "./view";
import { gripClass, PanelBar, Waiting } from "./parts";
import { showsWait, waitPhase } from "../ui/feedback";
import { Segmented } from "../ui/segmented";

import { Counts, patchLines, type QuoteTarget, quoteControl, type SideLine } from "../conversation/file-changes";
import { focusRing, hover } from "../ui/states";
import * as icon from "../ui/icon";

/** Uncommitted changes (`git diff`), at `path` when given; with `turn` (a prompt's id, or one reply's), only that turn's tool-call edits. */
type ChangesData = { kind: "changes"; path?: string; turn?: string };

/** The messages of turn `id`: a prompt and the replies after it, or one reply. */
function turnMessages(messages: AgentMessage[], id: string) {
  const at = messages.findIndex((message) => message.id === id);
  if (at < 0 || messages[at].role !== "user") return messages.slice(at, at + 1);
  const next = messages.findIndex((message, index) => index > at && message.role === "user");
  return messages.slice(at + 1, next < 0 ? undefined : next);
}

/** File list rows shown above the diff before it scrolls, where narrow. */
const listRows = 5;
/** The file list's width where wide, and its minimum. */
const listWidth = { size: 240, least: 160 };

const layouts = [
  { id: "unified", label: "Unified" },
  { id: "split", label: "Split" },
] as const;

/** Git's letter and color for a status. */
const statuses: Record<ChangedFile["status"], [string, string]> = {
  modified: ["M", "text-warn"],
  added: ["A", "text-up"],
  deleted: ["D", "text-down"],
  renamed: ["R", "text-info"],
  copied: ["C", "text-info"],
};

const linesOf = (text: string) => {
  const lines = text.split("\n");
  if (text.endsWith("\n")) lines.pop();
  return text ? lines : [];
};

/** One hunk turning `deleted` lines into `added` lines, from line `at` of each side. */
const hunk = (deleted: string[], added: string[], at: number) =>
  `@@ -${deleted.length ? at : at - 1},${deleted.length} +${added.length ? at : at - 1},${added.length} @@\n${deleted.map((line) => `-${line}\n`).join("")}${added.map((line) => `+${line}\n`).join("")}`;

/**
 * A reply's file edits (Claude's Edit and Write, Codex's file changes) as one patch, each file once. The agent says
 * what it replaced, not where, so each edit's hunk is numbered after the previous. Calls that did not finish are left out.
 */
export function turnPatch(parts: AgentPart[], workspace: string) {
  const files = new Map<string, { header: string; hunks: string[]; next: number }>();
  const file = (path: string, header = "") => {
    const name = shortPath(normalize(path), workspace);
    const found = files.get(name) ?? { header: "", hunks: [], next: 1 };
    found.header ||= header;
    files.set(name, found);
    return found;
  };
  for (const part of parts) {
    if (!("state" in part) || part.state !== "output-available") continue;
    if (part.type === "tool-edit" && part.input.file_path) {
      const edit = file(part.input.file_path);
      const [deleted, added] = [linesOf(part.input.old_string ?? ""), linesOf(part.input.new_string ?? "")];
      edit.hunks.push(hunk(deleted, added, edit.next));
      edit.next += Math.max(deleted.length, added.length) + 1;
    } else if (part.type === "tool-write" && part.input.file_path) {
      const write = file(part.input.file_path);
      const added = linesOf(part.input.content ?? "");
      write.hunks = [hunk([], added, 1)];
      write.next = added.length + 1;
    } else if (part.type === "tool-fileChange") {
      for (const change of part.input.changes ?? []) {
        if (!change?.path) continue;
        const kind = change.kind?.type;
        if (kind === "add") file(change.path, "new file mode 100644\n").hunks.push(hunk([], linesOf(change.diff ?? ""), 1));
        else if (kind === "delete") file(change.path, "deleted file mode 100644\n").hunks.push(hunk(linesOf(change.diff ?? ""), [], 1));
        else {
          const moved = change.kind?.type === "update" ? change.kind.move_path : null;
          const target = file(moved ?? change.path, moved ? `rename from ${shortPath(change.path, workspace)}\nrename to ${shortPath(moved, workspace)}\n` : "");
          // Its hunks as they are: a diff's own `---`/`+++` lines are this patch's.
          const body = (change.diff ?? "").replace(/^(---|\+\+\+) .*\n/gm, "");
          if (body.trim()) target.hunks.push(body.endsWith("\n") ? body : `${body}\n`);
        }
      }
    }
  }
  return [...files].map(([path, { header, hunks }]) => {
    const [from, to] = [header.startsWith("new") ? "/dev/null" : `a/${path}`, header.startsWith("deleted") ? "/dev/null" : `b/${path}`];
    const old = /^rename from (.*)$/m.exec(header)?.[1];
    return `diff --git a/${old ?? path} b/${path}\n${header}${hunks.length ? `--- ${old ? `a/${old}` : from}\n+++ ${to}\n${hunks.join("")}` : ""}`;
  }).join("");
}

export function ChangesPanel(props: PanelProps<ChangesData>) {
  useChatLease(() => props.host, () => props.panel.turn ? props.session : undefined);
  // How it was looked at when last shown (`Review` keeps the diff's scroll, selection and collapsed files).
  const memory = panelView.of("changes", props.viewKey);
  const left = memory.get();
  const info = () => props.host.sessions().find((session) => session.id === props.session);
  // Own values: the session list changes far more often than these.
  const workspace = computed(() => props.workspace);
  const busy = computed(() => {
    const status = info()?.status;
    return status !== undefined && turnBusy(status);
  });
  const changes = queries.changes(() => (props.panel.turn ? undefined : [props.host, workspace()]));
  // Read again when a turn ends: the agent changed files.
  let running = false;
  effect(() => {
    if (running && !busy()) changes.refetch();
    running = busy();
  });

  // The turn's patch is built again on each streamed chunk; as a string it compares by value, so a chunk that edits no
  // file wakes nothing after it.
  const turnPatchText = computed(() => {
    const turn = props.panel.turn;
    if (!turn) return undefined;
    const replies = props.session ? turnMessages(props.host.chat(props.session).messages, turn) : [];
    return turnPatch(replies.flatMap((reply) => reply.parts), workspace());
  });
  const turnChanges = computed((): Changes | undefined => {
    const patch = turnPatchText();
    return patch === undefined ? undefined : { repo: true, patch, files: patchFiles(patch) };
  });
  // Behind another tab it holds what it showed and wakes for nothing: the latest comes as it shows.
  const shown = freezeWhileHidden(() => turnChanges() ?? changes(), () => props.shown?.() ?? true);
  const repo = () => {
    const now = shown();
    return now?.repo ? now : undefined;
  };
  // The diff's own counts: it diffs each hunk's lines (an agent's edit replaces a block, its lines mostly the same),
  // and leaves whitespace out while it is ignored.
  const stats = signal<DiffStats>();
  const ignoreWhitespace = signal(left.ignoreWhitespace ?? false);
  // Quoted lines go to the composer shown with the panel.
  const target = (): QuoteTarget | undefined =>
    props.session === undefined && props.draft === undefined ? undefined : { host: props.host, workspace: workspace(), session: props.session, draft: props.draft };

  const width = signal(0);
  const wide = () => width() >= ownWidths.changesSplit;
  const chosenLayout = signal<"unified" | "split">(left.layout ?? display().diffLayout);
  effect(() => memory.set({ ignoreWhitespace: ignoreWhitespace(), layout: chosenLayout() }));
  const layout = () => (wide() ? chosenLayout() : "unified");
  const failure = () => {
    const error = changes.error();
    return error === undefined ? undefined : messageOf(error);
  };
  // Content and state: the first read's placeholder by the waiting thresholds; a refresh keeps the diff and shows its
  // spinner in the bar.
  const phase = waitPhase(() => !shown() && !failure());
  const ready = () => (showsWait(phase()) ? undefined : shown());
  const refreshPhase = waitPhase(() => changes.loading() && !!changes());

  return (
    <View class="flex-1 bg-background" onLayout={({ bounds }) => width.set(bounds.size.width)}>
      <PanelBar>
        <Text class="text-xs font-medium text-foreground">{props.panel.turn ? "Changes in this turn" : "Uncommitted changes"}</Text>
        <If when={repo()?.files.length}>
          {(count) => (
            <View class="flex-row items-center gap-2">
              <Text class="text-xs text-muted-foreground">{`${count()} ${count() === 1 ? "file" : "files"}`}</Text>
              <If when={stats()}>{(counted) => <Counts added={counted().added} removed={counted().deleted} />}</If>
            </View>
          )}
        </If>
        <View class="flex-1" />
        <IconButton kind="chip" icon={icon.whitespace} label="Hide whitespace changes" selected={ignoreWhitespace()} onPress={() => ignoreWhitespace.set(!ignoreWhitespace())} />
        <If when={wide()}>
          <Segmented label="Diff layout" options={layouts} value={chosenLayout()} onChange={chosenLayout.set} />
        </If>
        {/* A refresh shows in Refresh's own place, at its size, so nothing in the bar moves. */}
        <If when={!props.panel.turn}>
          <If when={showsWait(refreshPhase())} else={<IconButton kind="chip" icon={icon.refresh} label="Refresh" onPress={changes.refetch} />}>
            <View class={`${tiny} items-center justify-center`}>
              <Spinner label="Refreshing" />
            </View>
          </If>
        </If>
      </PanelBar>
      <If
        when={ready()}
        else={
          <If when={failure()} else={<Waiting phase={phase()} title="Reading changes…" slow={`Still asking git on ${props.host.name}…`} onRetry={changes.refetch} />}>
            {(message) => (
              <Empty icon={icon.warning} title="Couldn't read the changes" detail={message()}>
                <Button label="Try again" onPress={changes.refetch} />
              </Empty>
            )}
          </If>
        }
      >
        <If
          when={repo()}
          else={<Empty icon={icon.repository} title="Not a git repository" detail={`${nameOf(workspace())} isn't in a git repository, so Koi can't tell what changed.`} />}
        >
          {(found) => (
            <If
              when={found().files.length}
              else={<Empty icon={icon.branch} title="No changes" detail={props.panel.turn ? "This turn edited no files." : "The working tree matches the last commit."} />}
            >
              <Review
                workspace={workspace()}
                changes={found()}
                layout={layout()}
                wide={wide()}
                ignoreWhitespace={ignoreWhitespace()}
                memory={memory}
                path={props.panel.path}
                open={props.open}
                onStats={stats.set}
                // A turn's patch numbers an agent's edits one after another, not where they are in the file: its
                // lines are quoted without numbers.
                quote={target() && quoteControl(target, (side) => numbered(patchLines(found().patch, side), !props.panel.turn))}
              />
            </If>
          )}
        </If>
      </If>
    </View>
  );
}

/** `lines`, their numbers kept only when they are the file's. */
const numbered = (lines: SideLine[], kept: boolean): SideLine[] => (kept ? lines : lines.map(({ path, text }) => ({ path, text })));

function Review(props: {
  workspace: string;
  changes: Extract<Changes, { repo: true }>;
  layout: "unified" | "split";
  wide: boolean;
  ignoreWhitespace: boolean;
  /** The panel's memory: what is put back as the diff is made again, and kept as it changes. */
  memory: Memory<"changes">;
  path?: string;
  open: PanelProps<ChangesData>["open"];
  onStats: (stats: DiffStats) => void;
  /** The control beside selected lines that quotes them into the composer; none where there is no composer. */
  quote?: (range: DiffLineRange) => JSX.Element;
}) {
  const diff = signal<DiffViewRef>();
  // Read as the diff is made: what it reports while it settles must not replace it before it is put back.
  const left = props.memory.get();
  const selected = signal<string | undefined>(left.selected);
  const show = (path: string) => {
    selected.set(path);
    props.memory.set({ selected: path });
    diff()?.scrollToFile(path);
  };
  // The files collapsed, kept as headers are pressed.
  const collapsed = new Set(left.collapsed);
  // Scrolls to the panel's file once the diff has it, and again for another; not again when other files change.
  const revealed = computed(() => {
    const path = props.path && shortPath(normalize(props.path), props.workspace);
    return path && props.changes.files.some((file) => file.path === path) ? path : undefined;
  });
  effect(() => {
    const ref = diff();
    const path = revealed();
    if (!ref || !path) return;
    const timer = setTimeout(() => show(path), 0);
    return () => clearTimeout(timer);
  });
  // Put back once, as the diff first has its rows (unless the panel asks for a file): the files collapsed and the lines
  // selected first, then the scroll, which the collapsing would have moved.
  let restored = false;
  effect(() => {
    const ref = diff();
    if (!ref || restored || untracked(revealed)) return;
    restored = true;
    const timer = setTimeout(() => {
      for (const path of left.collapsed ?? []) ref.collapseFile(path);
      if (left.lines) ref.setSelectedLines(left.lines);
      setTimeout(() => left.scroll && ref.setScrollOffset({ x: 0, y: left.scroll }), 0);
    }, 0);
    return () => clearTimeout(timer);
  });
  const open = (path: string) => props.open({ kind: "file", path: `${props.workspace}/${path}` });
  const header = (file: DiffFile) => (
    <Pressable onPress={() => diff()?.toggleFile(file.path)} accessibilityLabel={`${file.collapsed ? "Expand" : "Collapse"} ${file.path}`} class={`flex-1 flex-row items-center gap-2 border-b-(length:--hairline) border-border bg-secondary pl-2 pr-1 ${focusRing}`}>
      <Icon icon={file.collapsed ? icon.chevronRight : icon.chevronDown} size={iconSize.mark} class="text-muted-foreground" />
      <Text class={`font-mono text-xs ${statuses[file.status][1]}`}>{statuses[file.status][0]}</Text>
      <Text class="line-clamp-1 flex-1 text-xs font-medium text-foreground">{file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}</Text>
      <If when={file.binary} else={<Counts added={file.added} removed={file.deleted} />}>
        <Text class="text-xs text-muted-foreground">Binary</Text>
      </If>
      <If when={file.status !== "deleted"}>
        <IconButton kind="chip" icon={icon.file} label={`Open ${nameOf(file.path)}`} onPress={() => open(file.path)} />
      </If>
    </Pressable>
  );
  // The narrow list is as tall as its rows, up to `listRows`.
  const row = () => token("control-sm");
  // The list's size as the user dragged it, per axis.
  const sizes = signal<{ wide?: number; narrow?: number }>(left.sizes ?? {});
  const listSize = () => (props.wide ? (sizes().wide ?? listWidth.size) : (sizes().narrow ?? Math.min(props.changes.files.length, listRows) * row()));
  return (
    <ResizablePanelGroup axis={props.wide ? "horizontal" : "vertical"} handleClass="bg-border" handleThumbClass={gripClass} handleAccessibilityLabel="Resize the file list" class="flex-1">
      <ResizablePanel
        size={listSize()}
        minSize={props.wide ? listWidth.least : row()}
        maxSize={props.wide ? undefined : props.changes.files.length * row()}
        onResize={({ size }) => {
          sizes.update((was) => ({ ...was, [props.wide ? "wide" : "narrow"]: size }));
          props.memory.set({ sizes: untracked(sizes) });
        }}
      >
        <Scroll accessibilityLabel="Changed files" class="flex-1">
          <Each of={props.changes.files} key={(file) => file.path}>
            {(file) => (
              <Pressable
                onPress={() => show(file().path)}
                accessibilityLabel={file().path}
                accessibilityState={{ selected: selected() === file().path }}
                // Hover (a pointer's only: Input) washes over the selection, as it did (`hover:` outranks `selected:`).
                class={`${small} flex-row items-center gap-2 px-3 ${hover("hover:bg-hover")} selected:bg-selected ${focusRing}`}
              >
                <Text class={`w-3 font-mono text-xs ${statuses[file().status][1]}`}>{statuses[file().status][0]}</Text>
                <Text class="line-clamp-1 shrink text-xs text-foreground">{nameOf(file().path)}</Text>
                <Text class="line-clamp-1 flex-1 text-xs text-faint">{file().path.includes("/") ? folderOf(file().path) : ""}</Text>
                <If when={file().binary} else={<Counts added={file().added} removed={file().deleted} />}>
                  <Text class="text-xs text-faint">bin</Text>
                </If>
              </Pressable>
            )}
          </Each>
        </Scroll>
      </ResizablePanel>
      <ResizablePanel minSize={120}>
        <DiffView
          ref={(ref) => diff.set(ref)}
          patch={props.changes.patch}
          layout={props.layout}
          softWrap={props.layout === "unified" && display().wrapLines}
          fontSize={token("text-code")}
          ignoreWhitespace={props.ignoreWhitespace}
          renderFileHeader={header}
          renderAddAnnotation={props.quote}
          onStatsChange={({ stats }) => props.onStats(stats)}
          onScroll={({ offset }) => props.memory.set({ scroll: offset.y })}
          onLineSelectionChange={({ range }) => props.memory.set({ lines: range })}
          onFileToggle={({ file }) => {
            if (file.collapsed) collapsed.add(file.path);
            else collapsed.delete(file.path);
            props.memory.set({ collapsed: [...collapsed] });
          }}
          class="flex-1"
        />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

export const changesPanel = definePanel<ChangesData>({
  kind: "changes",
  name: "Changes",
  icon: icon.diff,
  id: (panel) => panel.turn,
  title: (panel) => (panel.turn ? "Turn changes" : "Changes"),
  data: z.object({ kind: z.literal("changes"), path: z.string().optional(), turn: z.string().optional() }),
  follows: (panel) => panel.turn !== undefined,
  Content: ChangesPanel,
  tile: { hint: () => "What git sees uncommitted, as a diff", shortcut: "koi::ShowChanges", panel: () => ({ kind: "changes" }) },
});
