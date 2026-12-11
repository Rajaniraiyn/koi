import { batch, Clipboard, computed, effect, signal, Text, View } from "nsh";
import { Empty } from "../ui/empty";
import { Input, Tree, type TreeEntry, type TreeItem } from "nsh/base";
import { Icon } from "../ui/glyph";
import { busy as turnBusy, type FileEntry, type FileMatch } from "../host";
import { revealExternally } from "../app/links";
import { Button, IconButton } from "../ui/button";
import { ContextMenu, type MenuAction } from "../ui/menu";
import { iconSize, tiny, treeRow } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { notify } from "../ui/toast";
import { messageOf } from "../lib/errors";
import { z } from "zod";
import { definePanel, type PanelProps } from "./kind";
import { panelView } from "./view";
import { BarField, barInput, Waiting } from "./parts";
import { showsWait, waitPhase } from "../ui/feedback";
import { direct } from "../lib/input";
import { conventions } from "../lib/traits";
import { hover, rowFocusRing } from "../ui/states";
import * as icon from "../ui/icon";

const tones: Record<string, string> = { M: "text-warn", A: "text-up", U: "text-up", D: "text-down", R: "text-info" };
const matchLimit = 200;
/** How long typing pauses before the filter asks the host, in milliseconds. */
const searchDelay = 150;
/** Indent per level, in points. */
const indent = 12;

type Listing = { entries: FileEntry[] } | { failure: string };

/** A file or folder at `path` from the workspace, a filter match, or a folder's note (listing, failed). */
type Row = { path: string; folder: boolean; status?: string; note?: string };

type FilesData = { kind: "files" };

export function FilesPanel(props: PanelProps<FilesData>) {
  // Each folder's listing, by path from the workspace (`""` is the root).
  // The tree as it was left: the folders open, the row chosen and the filter typed.
  const memory = panelView.of("files", props.viewKey);
  const left = memory.get();
  const listings = signal<Record<string, Listing>>({});
  const expanded = signal<string[]>(left.expanded ?? []);
  const selected = signal<string | null>(left.selected ?? null);
  const refreshing = signal(false);
  const query = signal(left.query ?? "");
  effect(() => memory.set({ expanded: expanded(), selected: selected(), query: query() }));
  const matches = signal<{ query: string; found: FileMatch[] } | { query: string; failure: string }>();

  const listingOf = (dir: string): Promise<Listing> =>
    props.host.listFiles(props.workspace, dir).then(
      (entries) => ({ entries }),
      (error: unknown) => ({ failure: messageOf(error) }),
    );
  async function list(dir: string) {
    const listing = await listingOf(dir);
    listings.update((all) => ({ ...all, [dir]: listing }));
  }
  // Every shown folder again, applied in one write so the tree is built once.
  async function refresh() {
    refreshing.set(true);
    const dirs = ["", ...expanded()];
    const listed = await Promise.all(dirs.map(listingOf));
    batch(() => {
      listings.update((all) => ({ ...all, ...Object.fromEntries(dirs.map((dir, at) => [dir, listed[at]])) }));
      refreshing.set(false);
    });
  }
  // The root and the folders that were open: each lists as it did, so the tree comes back whole.
  for (const dir of ["", ...expanded()]) void list(dir);

  // Listed again when a turn ends: the agent changed files.
  const busy = computed(() => {
    const status = props.host.sessions().find((session) => session.id === props.session)?.status;
    return status !== undefined && turnBusy(status);
  });
  let running = false;
  effect(() => {
    if (running && !busy()) void refresh();
    running = busy();
  });

  // Filter: the host's search once typing pauses; only the latest query's answer is kept.
  effect(() => {
    const asked = query().trim();
    if (!asked) {
      matches.set(undefined);
      return;
    }
    let latest = true;
    const timer = setTimeout(() => {
      props.host.findFiles(props.workspace, asked, matchLimit).then(
        (found) => latest && matches.set({ query: asked, found }),
        (error: unknown) => latest && matches.set({ query: asked, failure: messageOf(error) }),
      );
    }, searchDelay);
    return () => {
      latest = false;
      clearTimeout(timer);
    };
  });

  // One lookup for every folder row's icon, not a scan each.
  const opened = computed(() => new Set(expanded()));

  const rows = new Map<string, Row>();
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
      // An unlisted folder holds a note item, so it shows as expandable.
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
  // Content and state: the first listing's placeholder by the waiting thresholds.
  const phase = waitPhase(() => !root());
  const refreshPhase = waitPhase(refreshing);
  const listed = () => !showsWait(phase()) && root() && !rootFailure();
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
          // OS axis: the file manager's own name ("Show in Finder", "Show in Explorer").
          { id: "reveal", label: props.host.connection ? "Copy path to show it on its machine" : conventions.revealLabel, accessibilityLabel: conventions.revealLabel },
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
              icon={row.folder ? (opened().has(entry.id) ? icon.folderOpen : icon.folder) : icon.file}
              size={iconSize.inline}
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
      <View class="flex-row items-center gap-1 border-b-(length:--hairline) border-border p-1">
        <BarField icon={icon.search}>
          <Input
            value={query()}
            onChange={({ value }) => query.set(value)}
            placeholder="Filter files"
            accessibilityLabel="Filter files"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            class={barInput}
          />
        </BarField>
        {/* Listing again shows in Refresh's own place, at its size, so nothing in the bar moves. */}
        <If when={showsWait(refreshPhase())} else={<IconButton icon={icon.refresh} label="Refresh" kind="chip" onPress={() => void refresh()} />}>
          <View class={`${tiny} items-center justify-center`}>
            <Spinner label="Listing again" />
          </View>
        </If>
      </View>
      <If
        when={listed()}
        else={
          <If when={rootFailure()} else={<Waiting phase={phase()} title="Listing files…" slow={`Still listing on ${props.host.name}…`} onRetry={() => void refresh()} />}>
            {(failure) => (
              <Empty icon={icon.warning} title="Couldn't list the files" detail={failure()}>
                <Button label="Try again" onPress={() => void refresh()} />
              </Empty>
            )}
          </If>
        }
      >
        <View class="flex-1">
          <Tree
            items={items()}
            expanded={expanded()}
            selected={selected()}
            // A folder opening or closing moves the rows after it with nsh's native spring (none with reduced motion),
            // so the eye follows where they went; the keyboard's arrows get it too, as Finder's and Explorer's trees do.
            reveal
            onExpandedChange={({ expanded: next }) => expanded.set(next)}
            onExpand={({ id }) => {
              if (!listings()[id]) void list(id);
            }}
            onSelectedChange={({ selected: next }) => {
              selected.set(next);
              // A hand on the glass (a finger, a pen) has no arrow keys to move the selection first, so a tap opens the
              // file; a click selects, and a double click or Enter opens it.
              const row = rows.get(next);
              if (direct() && row && !row.folder && !row.note) open(row.path);
            }}
            onAction={({ id }) => {
              const row = rows.get(id);
              if (row && !row.folder && !row.note) open(row.path);
            }}
            accessibilityLabel="Files"
            class="flex-1"
            listClass="py-1"
            itemClass={`group ${treeRow} mx-1 rounded-(--radius-control) ${hover("hover:bg-hover")} selected:bg-selected ${rowFocusRing}`}
            renderItem={renderItem}
            empty={
              <Empty
                icon={matches() ? icon.search : icon.file}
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
  icon: icon.fileTree,
  data: z.object({ kind: z.literal("files") }),
  Content: FilesPanel,
  tile: { hint: () => "The workspace's files, as a tree", panel: () => ({ kind: "files" }) },
});
