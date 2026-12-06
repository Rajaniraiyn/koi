// The workspace's changes beside the conversation, as T3 Code's diff panel:
// what git sees uncommitted (untracked files as added), in nsh's `DiffView`,
// with a list of the files (status, lines added and deleted) that scrolls the
// diff to one: above the diff, as tall as its rows up to five, where the panel
// is narrow, beside it where it is wide, a handle between them sharing the
// room. Unified, or side by side where the panel is wide; each file collapses
// under its header, which also opens the file. It reads git again on Refresh
// and whenever the session's turn ends (the agent changed files).
// With a turn, it shows that reply's edits instead: its tool calls' (Claude's
// Edit and Write, Codex's file changes; a subagent's among them), as the agent
// made them, live while the turn runs.
import { computed, effect, resource, Scroll, signal, Text, token, View } from "nsh";
import { Button as Pressable, DiffView, type DiffFile, type DiffViewRef, ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { Icon } from "nsh-icon";
import { ChevronDown, ChevronRight, FileDiff, FileText, FolderGit2, GitBranch, RotateCw, TriangleAlert } from "nsh-icon-lucide";
import type { ChangedFile, Changes, Host } from "../host";
import { patchFiles } from "../host/files";
import type { AgentPart } from "../host/messages";
import { folderOf, nameOf, normalize } from "../app/links";
import { display } from "../settings/preferences";
import { Button, IconButton } from "../ui/button";
import { iconSize, small } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { messageOf } from "../lib/errors";
import { definePanel, type PanelProps } from "./kind";
import { gripClass, PanelBar, Segmented, State } from "./parts";

/** The workspace's uncommitted changes (`git diff`), at `path` when given; with `turn`, only what that turn's tool calls changed. */
type ChangesData = { kind: "changes"; path?: string; turn?: string };
import { touch } from "../lib/platform";
import { Counts } from "../conversation/file-changes";
import { shortPath } from "../conversation/scope";
import { focusRing } from "../ui/states";

/** How wide the panel is before the diff shows side by side, and before the file list sits beside it. */
const splitWidth = 760;
/** The file list's rows shown above the diff before it scrolls, where the panel is narrow. */
const listRows = 5;
/** The file list's width beside the diff, where the panel is wide, and the least the user can make it. */
const listWidth = { size: 240, least: 160 };

const layouts = [
  { label: "Unified", value: "unified" },
  { label: "Split", value: "split" },
] as const;

/** A status as git's letter, and its color. */
const statuses: Record<ChangedFile["status"], [string, string]> = {
  modified: ["M", "text-warn"],
  added: ["A", "text-up"],
  deleted: ["D", "text-down"],
  renamed: ["R", "text-info"],
  copied: ["C", "text-info"],
};

/** A text's lines, without the empty one after its last line break. */
const linesOf = (text: string) => {
  const lines = text.split("\n");
  if (text.endsWith("\n")) lines.pop();
  return text ? lines : [];
};

/** One hunk of `old` lines turned into `added` lines, from line `at` of each side. */
const hunk = (deleted: string[], added: string[], at: number) =>
  `@@ -${deleted.length ? at : at - 1},${deleted.length} +${added.length ? at : at - 1},${added.length} @@\n${deleted.map((line) => `-${line}\n`).join("")}${added.map((line) => `+${line}\n`).join("")}`;

/**
 * The edits of a reply's tool calls as one patch, each file once: Claude's Edit (its old text become its new) and
 * Write (its text, all added), Codex's file changes (their diffs; a file added or deleted whole). An edit's lines are
 * numbered from its own first line (the agent says what it replaced, not where), each after the last. Calls that
 * failed, were denied or have not run changed nothing and are left out.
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
  const info = () => props.host.sessions().find((session) => session.id === props.session);
  // Each a value of its own: the list changes far more often than these do.
  const workspace = computed(() => props.workspace);
  const busy = computed(() => info()?.status === "streaming" || info()?.status === "submitted");
  const changes = resource(
    () => !props.panel.turn && workspace(),
    (at): Promise<Changes> => props.host.changes(at),
  );
  // Read again once a turn ends: the agent changed files.
  let running = false;
  effect(() => {
    if (running && !busy()) changes.refetch();
    running = busy();
  });

  /** A turn's edits: the reply's tool calls, a subagent's too. */
  const turnChanges = computed((): Changes | undefined => {
    const turn = props.panel.turn;
    if (!turn) return undefined;
    // A turn is its session's: without one (the draft) it has no edits to show.
    const reply = props.session ? props.host.chat(props.session).messages.find((message) => message.id === turn) : undefined;
    const patch = turnPatch(reply?.parts ?? [], workspace());
    return { repo: true, patch, files: patchFiles(patch) };
  });
  const shown = () => turnChanges() ?? changes();
  /** The changes, when the workspace is in a repository. */
  const repo = () => {
    const now = shown();
    return now?.repo ? now : undefined;
  };
  const total = (count: "added" | "deleted") => repo()?.files.reduce((sum, file) => sum + file[count], 0) ?? 0;

  const width = signal(0);
  const wide = () => width() >= splitWidth;
  const chosenLayout = signal<"unified" | "split">(display().diffLayout);
  const layout = () => (wide() ? chosenLayout() : "unified");
  const failure = () => {
    const error = changes.error();
    return error === undefined ? undefined : messageOf(error);
  };

  return (
    <View class="flex-1 bg-background" onLayout={({ bounds }) => width.set(bounds.size.width)}>
      <PanelBar>
        <Text class="text-xs font-medium text-foreground">{props.panel.turn ? "Changes in this turn" : "Uncommitted changes"}</Text>
        <If when={repo()?.files.length}>
          {(count) => (
            <View class="flex-row items-center gap-2">
              <Text class="text-xs text-muted-foreground">{`${count()} ${count() === 1 ? "file" : "files"}`}</Text>
              <Counts added={total("added")} removed={total("deleted")} />
            </View>
          )}
        </If>
        <View class="flex-1" />
        <If when={changes.loading() && changes()}>
          <Spinner label="Refreshing" />
        </If>
        <If when={wide()}>
          <Segmented options={layouts} value={chosenLayout()} onChange={chosenLayout.set} />
        </If>
        <If when={!props.panel.turn}>
          <IconButton small icon={RotateCw} label="Refresh" onPress={changes.refetch} />
        </If>
      </PanelBar>
      <If
        when={shown()}
        else={
          <If when={failure()} else={<State title="Reading changes…"><Spinner label="Reading changes" /></State>}>
            {(message) => (
              <State icon={TriangleAlert} title="Couldn't read the changes" detail={message()}>
                <Button label="Try again" onPress={changes.refetch} />
              </State>
            )}
          </If>
        }
      >
        <If
          when={repo()}
          else={<State icon={FolderGit2} title="Not a git repository" detail={`${nameOf(workspace())} isn't in a git repository, so Koi can't tell what changed.`} />}
        >
          {(found) => (
            <If
              when={found().files.length}
              else={<State icon={GitBranch} title="No changes" detail={props.panel.turn ? "This turn edited no files." : "The working tree matches the last commit."} />}
            >
              <Review host={props.host} workspace={workspace()} changes={found()} layout={layout()} wide={wide()} path={props.panel.path} open={props.open} />
            </If>
          )}
        </If>
      </If>
    </View>
  );
}

/** The files and their diff. */
function Review(props: {
  host: Host;
  workspace: string;
  changes: Extract<Changes, { repo: true }>;
  layout: "unified" | "split";
  wide: boolean;
  path?: string;
  open: PanelProps<ChangesData>["open"];
}) {
  const diff = signal<DiffViewRef>();
  const selected = signal<string>();
  const show = (path: string) => {
    selected.set(path);
    diff()?.scrollToFile(path);
  };
  // The panel's file, once the diff has it (and again when the panel is opened at another).
  effect(() => {
    const ref = diff();
    const path = props.path && shortPath(normalize(props.path), props.workspace);
    if (ref && path && props.changes.files.some((file) => file.path === path)) setTimeout(() => show(path), 0);
  });
  const open = (path: string) => props.open({ kind: "file", path: `${props.workspace}/${path}` });
  const header = (file: DiffFile) => (
    <Pressable onPress={() => diff()?.toggleFile(file.path)} accessibilityLabel={`${file.collapsed ? "Expand" : "Collapse"} ${file.path}`} class={`flex-1 flex-row items-center gap-2 border-b border-border bg-secondary pl-2 pr-1 ${focusRing}`}>
      <Icon icon={file.collapsed ? ChevronRight : ChevronDown} size={iconSize.tiny} class="text-muted-foreground" />
      <Text class={`font-mono text-xs ${statuses[file.status][1]}`}>{statuses[file.status][0]}</Text>
      <Text class="line-clamp-1 flex-1 text-xs font-medium text-foreground">{file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}</Text>
      <If when={file.binary} else={<Counts added={file.added} removed={file.deleted} />}>
        <Text class="text-xs text-muted-foreground">Binary</Text>
      </If>
      <If when={file.status !== "deleted"}>
        <IconButton small icon={FileText} label={`Open ${nameOf(file.path)}`} onPress={() => open(file.path)} />
      </If>
    </Pressable>
  );
  /** A row's height, a pointer's or a finger's: the narrow list is as tall as its rows, up to `listRows` of them. */
  const row = () => token(touch ? "control-sm-touch" : "control-sm");
  /** The list's size as the user left it, by axis: dragged beside the diff or above it. */
  const sizes = signal<{ wide?: number; narrow?: number }>({});
  const listSize = () => (props.wide ? (sizes().wide ?? listWidth.size) : (sizes().narrow ?? Math.min(props.changes.files.length, listRows) * row()));
  return (
    <ResizablePanelGroup axis={props.wide ? "horizontal" : "vertical"} handleClass="bg-border" handleThumbClass={gripClass} handleAccessibilityLabel="Resize the file list" class="flex-1">
      <ResizablePanel
        size={listSize()}
        minSize={props.wide ? listWidth.least : row()}
        maxSize={props.wide ? undefined : props.changes.files.length * row()}
        onResize={({ size }) => sizes.update((was) => ({ ...was, [props.wide ? "wide" : "narrow"]: size }))}
      >
        <Scroll accessibilityLabel="Changed files" class="flex-1">
          <Each of={props.changes.files} key={(file) => file.path}>
            {(file) => (
              <Pressable
                onPress={() => show(file().path)}
                accessibilityLabel={file().path}
                class={`${small} flex-row items-center gap-2 px-3 hover:bg-hover ${selected() === file().path ? "bg-selected" : ""} ${focusRing}`}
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
          renderFileHeader={header}
          class="flex-1"
        />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

export const changesPanel = definePanel<ChangesData>({
  kind: "changes",
  name: "Changes",
  icon: FileDiff,
  id: (panel) => panel.turn,
  title: (panel) => (panel.turn ? "Turn changes" : "Changes"),
  sessionBound: (panel) => !!panel.turn,
  Content: ChangesPanel,
  tile: { hint: () => "What git sees uncommitted, as a diff", shortcut: "changes", panel: () => ({ kind: "changes" }) },
});
