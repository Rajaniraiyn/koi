// The workspace's files as a tree, as T3 Code's file browser and VS Code's
// explorer: nsh's `Tree`, a folder listed by the host when it is first opened
// (the workspace's index, which `@` searches too: git's ignored files left out,
// hidden ones in), so a large workspace opens at once, from a phone as from the
// desktop. Each file's change as git sees it is a letter in the changes'
// colors, a folder's a dot. The filter field above it finds files by name as
// `@` does (typos forgiven, ranked by recent changes), and lists them flat.
// A double click or Return opens a file in a panel, as nsh's tree acts on an
// item (Finder's and Explorer's lists alike), so the arrow keys move through
// the files without opening each; on touch screens a tap opens it. Its context menu opens a file, copies its path or shows it in
// the system's file manager. It lists again on Refresh and once the session's
// turn ends (the agent changed files).
import { Clipboard, computed, effect, signal, Text, View } from "nsh";
import { Tree, type TreeEntry, type TreeItem } from "nsh/base";
import { Icon } from "nsh-icon";
import { FileText, Folder, FolderOpen, FolderTree, RotateCw, Search, TriangleAlert } from "nsh-icon-lucide";
import type { FileEntry, FileMatch, Host } from "../host";
import { revealExternally } from "../app/links";
import { Button } from "../ui/button";
import { IconButton } from "../ui/icon-button";
import { Input } from "../ui/input";
import { ContextMenu, type MenuAction } from "../ui/menu";
import { iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { notify } from "../ui/toast";
import { messageOf } from "../lib/errors";
import { definePanel, type PanelProps } from "./kind";
import { PanelBar, State } from "./parts";
import { terminal, touch } from "../lib/platform";

/** A change's letter's color, as the changes panel's. */
const tones: Record<string, string> = { M: "text-warn", A: "text-up", U: "text-up", D: "text-down", R: "text-info" };
/** How many files the filter lists. */
const matchLimit = 200;
/** The keyboard's place in the tree: the shared ring's color drawn inside the row, which the list clips at its sides. */
const rowFocus = terminal ? "focus-visible:bg-ring" : "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";
/** How far a level is indented, in points. */
const indent = 12;

/** A folder's listing: what is in it, or why it could not be listed. */
type Listing = { entries: FileEntry[] } | { failure: string };

/** What a row is: a file or folder at `path` from the workspace, a match of the filter, or a folder's note (listing, failed). */
type Row = { path: string; folder: boolean; status?: string; note?: string };

/** The workspace's files, as a tree. */
export type FilesData = { kind: "files" };

export function FilesPanel(props: PanelProps<FilesData>) {
  /** Each folder's listing, by its path from the workspace (`""` the workspace's own). */
  const listings = signal<Record<string, Listing>>({});
  const expanded = signal<string[]>([]);
  const selected = signal<string | null>(null);
  const refreshing = signal(false);
  const query = signal("");
  const matches = signal<{ query: string; found: FileMatch[] } | { query: string; failure: string }>();

  async function list(dir: string) {
    const listing: Listing = await props.host.listFiles(props.workspace, dir).then(
      (entries) => ({ entries }),
      (error: unknown) => ({ failure: messageOf(error) }),
    );
    listings.update((all) => ({ ...all, [dir]: listing }));
  }
  /** Lists the workspace and every open folder again. */
  async function refresh() {
    refreshing.set(true);
    await Promise.all(["", ...expanded()].map(list));
    refreshing.set(false);
  }
  void list("");

  // Listed again once a turn ends: the agent changed files.
  const busy = computed(() => {
    const status = props.host.sessions().find((session) => session.id === props.session)?.status;
    return status === "streaming" || status === "submitted";
  });
  let running = false;
  effect(() => {
    if (running && !busy()) void refresh();
    running = busy();
  });

  // The filter: the host's search, the latest query's answer kept.
  effect(() => {
    const asked = query().trim();
    if (!asked) return matches.set(undefined);
    props.host.findFiles(props.workspace, asked, matchLimit).then(
      (found) => query().trim() === asked && matches.set({ query: asked, found }),
      (error: unknown) => query().trim() === asked && matches.set({ query: asked, failure: messageOf(error) }),
    );
  });

  /** What each row is, by its id. */
  const rows = new Map<string, Row>();
  /** The tree's items under `dir`, its folders' children as far as they are listed. */
  const itemsIn = (dir: string): TreeItem[] => {
    const listing = listings()[dir];
    const note = (id: string, text: string): TreeItem[] => {
      rows.set(id, { path: dir, folder: false, note: text });
      return [{ id, label: text, disabled: true }];
    };
    if (!listing) return note(`${dir}\n…`, "Listing…");
    if ("failure" in listing) return note(`${dir}\n!`, `Couldn't list this folder: ${listing.failure}`);
    return listing.entries.map((entry) => {
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      rows.set(path, { path, folder: entry.folder, status: entry.status });
      // A folder not listed yet holds its note, so it shows as one that opens.
      return entry.folder ? { id: path, label: entry.name, children: itemsIn(path) } : { id: path, label: entry.name };
    });
  };
  const items = computed((): TreeItem[] => {
    rows.clear();
    const filtered = matches();
    if (!filtered) return itemsIn("");
    if ("failure" in filtered) return [];
    return filtered.found.map((match) => {
      rows.set(match.path, { path: match.path, folder: false });
      return { id: match.path, label: match.path };
    });
  });
  const root = () => listings()[""];
  const rootFailure = () => {
    const listing = root();
    return listing && "failure" in listing ? listing.failure : undefined;
  };
  const searchFailure = () => {
    const filtered = matches();
    return filtered && "failure" in filtered ? filtered.failure : undefined;
  };

  const absolute = (path: string) => `${props.workspace.replace(/\/$/, "")}/${path}`;
  const open = (path: string) => props.open({ kind: "file", path: absolute(path) });

  function act(id: "open" | "copy" | "reveal", row: Row) {
    if (id === "open") return open(row.path);
    if (id === "reveal") return void revealExternally(props.host, absolute(row.path));
    void Clipboard.writeText(absolute(row.path)).then(() => notify("Path copied"));
  }
  const actionsOf = (row: Row): MenuAction<"open" | "copy" | "reveal">[] =>
    row.note
      ? []
      : [
          ...(row.folder ? [] : [{ id: "open" as const, label: "Open" }]),
          { id: "copy", label: "Copy path" },
          { id: "reveal", label: props.host.connection ? "Copy path to show it on its machine" : "Show in file manager", accessibilityLabel: "Show in file manager" },
        ];

  const renderItem = (entry: TreeEntry) => {
    const row = rows.get(entry.id) ?? { path: entry.id, folder: entry.folder };
    const filtered = Boolean(matches());
    const slash = entry.label.lastIndexOf("/");
    return (
      <ContextMenu items={actionsOf(row)} onSelect={(id) => act(id, row)}>
        <View class="h-full flex-row items-center gap-1.5 pr-2" style={{ paddingLeft: 8 + entry.depth * indent }}>
          <If
            when={!row.note}
            else={<Text class="line-clamp-1 flex-1 pl-5 text-xs text-muted-foreground">{entry.label}</Text>}
          >
            <Icon
              icon={row.folder ? (expanded().includes(entry.id) ? FolderOpen : Folder) : FileText}
              size={iconSize.small}
              class={row.folder ? "text-muted-foreground" : "text-faint"}
            />
            <Text class="line-clamp-1 shrink text-sm text-foreground">{filtered && slash >= 0 ? entry.label.slice(slash + 1) : entry.label}</Text>
            <If when={filtered && slash >= 0}>
              <Text class="line-clamp-1 flex-1 text-xs text-muted-foreground">{entry.label.slice(0, slash)}</Text>
            </If>
            <View class="flex-1" />
            <If when={row.status}>
              {(status) =>
                row.folder ? (
                  <View accessibilityLabel="Changed inside" class={`size-1.5 rounded-full bg-current ${tones[status()] ?? "text-warn"}`} />
                ) : (
                  <Text accessibilityLabel={`Git status ${status()}`} class={`w-3 text-center font-mono text-xs ${tones[status()] ?? "text-warn"}`}>
                    {status()}
                  </Text>
                )
              }
            </If>
          </If>
        </View>
      </ContextMenu>
    );
  };

  return (
    <View accessibilityLabel="Files panel" class="flex-1 bg-background">
      <PanelBar class="gap-1 pl-2">
        <Icon icon={Search} size={iconSize.small} class="text-faint" />
        <Input
          value={query()}
          onChange={({ value }) => query.set(value)}
          placeholder="Filter files"
          accessibilityLabel="Filter files"
          class="h-6 flex-1 border-0 bg-transparent px-1 text-xs"
        />
        <If when={refreshing()}>
          <Spinner label="Listing again" />
        </If>
        <IconButton icon={RotateCw} label="Refresh" small onPress={() => void refresh()} />
      </PanelBar>
      <If
        when={root() && !rootFailure()}
        else={
          <If when={rootFailure()} else={<State title="Listing files…"><Spinner label="Listing files" /></State>}>
            {(failure) => (
              <State icon={TriangleAlert} title="Couldn't list the files" detail={failure()}>
                <Button label="Try again" onPress={() => void refresh()} />
              </State>
            )}
          </If>
        }
      >
        <View class="flex-1">
          <Tree
            items={items()}
            expanded={expanded()}
            selected={selected()}
            onExpandedChange={({ expanded: next }) => expanded.set(next)}
            onExpand={({ id }) => {
              if (!listings()[id]) void list(id);
            }}
            onSelectedChange={({ selected: next }) => {
              selected.set(next);
              // A tap opens a file on a touch screen, which has no arrow keys to move through the files with.
              const row = rows.get(next);
              if (touch && row && !row.folder && !row.note) open(row.path);
            }}
            onAction={({ id }) => {
              const row = rows.get(id);
              if (row && !row.folder && !row.note) open(row.path);
            }}
            accessibilityLabel="Files"
            class="flex-1"
            listClass="py-1"
            itemClass={`group ${touch ? "h-10" : "h-7"} mx-1 rounded-(--radius-control) hover:bg-hover selected:bg-selected ${rowFocus}`}
            renderItem={renderItem}
            empty={
              <State
                icon={matches() ? Search : FileText}
                title={matches() ? `No files match ${query().trim()}` : "No files"}
                detail={searchFailure() && `Couldn't search files: ${searchFailure()}`}
              />
            }
          />
        </View>
      </If>
    </View>
  );
}

export const filesPanel = definePanel<FilesData>({
  kind: "files",
  name: "Files",
  icon: FolderTree,
  Content: FilesPanel,
  tile: { hint: () => "The workspace's files, as a tree", panel: () => ({ kind: "files" }) },
});
