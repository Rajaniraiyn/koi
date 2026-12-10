// Picks a workspace folder on any machine: a sheet for a finger in a compact room, a dialog elsewhere. Folders are a
// tree from `/` listed from the host on first expand; the typed path and the tree follow each other (Tab completes,
// Return adds). `browseLocal` offers the system's dialog for this machine.
// One grid runs through it: the title, the path field, the hidden-folders toggle and the tree's rows share its edges,
// and every row keeps a chevron's slot and an icon's slot, so names line up at each depth. The sheet keeps its actions
// in its header (Add beside the title), so they show at its medium detent too; the dialog keeps them at its foot.
import { computed, effect, keymap, signal, Text, token, untracked, View } from "nsh";
import { picking } from "./nav";
import { Toggle, Tree, type TreeEntry, type TreeItem, type TreeRef } from "nsh/base";
import { Icon } from "../ui/glyph";
import { LocalFiles } from "../native/files";
import { notify } from "../ui/toast";
import type { Host } from "../host";
import { local } from "./machines";
import { Button, inDialogOrder, Tip } from "../ui/button";
import { focusRing, hover, press } from "../ui/states";
import { controlHeight, iconSize, inset } from "../ui/scale";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { overlayForm } from "../ui/surface";
import { BottomSheet } from "../ui/sheet";
import { hardwareKeyboard } from "../lib/input";
import { folderOf, nameOf } from "../lib/path";
import { cells } from "../lib/traits";
import { Spinner } from "../ui/spinner";
import { messageOf } from "../lib/errors";
import * as icon from "../ui/icon";

const hasSystemDialog = (host: Host) => host === local && !cells && LocalFiles.canPickFolder();

/** Whether this machine's own folders can be chosen in the system's dialog: a desktop (a touch screen on it makes no difference), not a terminal. */
export const canBrowseLocal = () => !!local && hasSystemDialog(local);

/** Adds a folder of this machine, chosen in the system's dialog from `from` (else home), as a workspace; undefined when cancelled. Without such a dialog it opens the app's picker. */
export async function browseLocal(from?: string): Promise<string | undefined> {
  if (!local) return;
  if (!canBrowseLocal()) {
    picking.set(local);
    return;
  }
  const picked = await LocalFiles.pickFolder("Add a workspace", from ?? local.home);
  if (!picked) return;
  await local.addWorkspace(picked);
  return picked;
}

type Listing = { state: "loading" } | { state: "listed"; names: string[] } | { state: "failed"; reason: string };
/** The id of a non-folder row under `path`: its listing loading, failed or empty. */
const note = (path: string, kind: "loading" | "failed" | "empty") => `${path}\n${kind}`;
const noteKind = (id: string) => (["loading", "failed", "empty"] as const).find((kind) => id.endsWith(`\n${kind}`));

const join = (folder: string, name: string) => (folder === "/" ? `/${name}` : `${folder}/${name}`);
/** `/`, then each folder down to `path`. */
const chain = (path: string) => ["/", ...path.split("/").filter(Boolean).map((_, index, all) => `/${all.slice(0, index + 1).join("/")}`)];
const reasonOf = (error: unknown) => {
  const message = messageOf(error);
  if (/EACCES|EPERM|permission/i.test(message)) return "Permission denied";
  if (/ENOENT|no such/i.test(message)) return "Not found";
  if (/ENOTDIR/i.test(message)) return "Not a folder";
  return "Cannot open this folder";
};
function commonPrefix(names: string[]) {
  let prefix = names[0] ?? "";
  for (const name of names) while (!name.startsWith(prefix)) prefix = prefix.slice(0, -1);
  return prefix;
}

export function FolderPicker(props: { host: Host; onClose: () => void; onChoose: (path: string) => void }) {
  const home = props.host.home;
  const hidden = signal(false);
  const listings = signal<Record<string, Listing>>({});
  const expanded = signal(chain(home));
  const selected = signal<string | null>(home);
  const typed = signal(`${home}/`);
  let tree: TreeRef | undefined;

  const pending = new Map<string, Promise<string[] | undefined>>();
  let generation = 0;
  const load = (path: string): Promise<string[] | undefined> => {
    const known = listings()[path];
    if (known?.state === "listed") return Promise.resolve(known.names);
    const running = pending.get(path);
    if (running) return running;
    const asked = generation;
    const set = (listing: Listing) => asked === generation && listings.update((all) => ({ ...all, [path]: listing }));
    set({ state: "loading" });
    const listing = props.host.folders(path, hidden()).then(
      (names) => (set({ state: "listed", names }), names),
      (error) => (set({ state: "failed", reason: reasonOf(error) }), undefined),
    );
    pending.set(path, listing);
    listing.finally(() => pending.delete(path));
    return listing;
  };
  const reload = () => {
    generation++;
    pending.clear();
    listings.set({});
    for (const path of expanded()) load(path);
  };
  reload();

  const itemOf = (path: string): TreeItem => {
    const listing = listings()[path];
    const label = path === "/" ? "/" : nameOf(path);
    if (!listing || listing.state === "loading") return { id: path, label, children: [{ id: note(path, "loading"), label: "Loading…", disabled: true }] };
    if (listing.state === "failed") return { id: path, label, children: [{ id: note(path, "failed"), label: listing.reason, disabled: true }] };
    if (!listing.names.length) return { id: path, label, children: [{ id: note(path, "empty"), label: "No folders", disabled: true }] };
    return { id: path, label, children: listing.names.map((name) => itemOf(join(path, name))) };
  };
  const items = () => [itemOf("/")];
  const shows = (path: string) => {
    const parent = listings()[folderOf(path)];
    return path === "/" || (parent?.state === "listed" && parent.names.includes(nameOf(path)));
  };

  const full = () => typed().replace(/^~(?=\/|$)/, home);
  const folder = () => folderOf(full());
  const prefix = () => full().slice(full().lastIndexOf("/") + 1);
  const chosen = () => (prefix() ? full() : folder());

  // Expands the tree down to the typed path and selects the deepest folder of it that shows.
  let typing = 0;
  const reveal = async () => {
    const run = ++typing;
    const path = chosen();
    let deepest = "/";
    for (const at of chain(path)) {
      if (!shows(at)) break;
      deepest = at;
      if (at !== path || !prefix()) await load(at);
      if (run !== typing) return;
    }
    const opened = chain(prefix() ? folderOf(deepest) : deepest);
    expanded.update((all) => [...new Set([...all, ...opened])]);
    selected.set(deepest);
    tree?.revealItem(deepest);
  };
  /** What Tab makes of the typed path: the one match in full, else the matches' common start; none when that adds nothing. */
  const completion = () => {
    const listing = listings()[folder()];
    if (listing?.state !== "listed") return;
    const matches = listing.names.filter((name) => name.toLowerCase().startsWith(prefix().toLowerCase()));
    const [only] = matches;
    const next = only === undefined ? undefined : matches.length === 1 ? `${join(folder(), only)}/` : join(folder(), commonPrefix(matches));
    return next !== undefined && next !== full() ? next : undefined;
  };

  reveal();

  const choose = (path = chosen()) => (props.onChoose(path), props.onClose());
  const browse = async () => {
    const picked = await LocalFiles.pickFolder("Add a workspace", folder()).catch((error: unknown) => void notify(`Couldn't open the folder dialog: ${messageOf(error)}`, { tone: "error" }));
    if (picked) choose(picked);
  };
  // Tab completes while the path has the focus and there is a completion; else it moves the focus on.
  const pathFocused = signal(false);
  effect(() => {
    if (!pathFocused()) return;
    untracked(() => load(folder()));
  });
  // Bound on whether there is a completion, not on each one: a binding rebuilds the platform's shortcut table.
  const completes = computed(() => completion() !== undefined);
  effect(() => {
    if (!pathFocused() || !completes()) return;
    return keymap.bind(
      "tab",
      () => {
        const next = untracked(completion);
        if (next === undefined) return;
        typed.set(next);
        reveal();
      },
      { when: "always", forFocus: true },
    );
  });
  // Return adds while the tree has the focus; an effect owns it, so it goes with the picker even when focus never leaves.
  const treeFocused = signal(false);
  effect(() => {
    if (!treeFocused()) return;
    return keymap.bind("enter", () => choose(), { forFocus: true, overFocused: true });
  });

  // A row: its depth's indent, a chevron's slot, an icon's slot, then the name; a note (loading, failed, empty) leaves
  // the chevron's slot empty, so its text lines up with the folders' names.
  const slot = "w-5 items-center justify-center";
  const row = (entry: TreeEntry) => {
    const kind = noteKind(entry.id);
    return (
      <View class={`${controlHeight} min-w-0 flex-1 flex-row items-center gap-1 pr-2`} style={{ paddingLeft: 4 + entry.depth * token("indent") }}>
        <View class={slot}>{kind ? null : <Icon icon={icon.chevronRight} size={iconSize.inline} class="text-faint group-aria-expanded:rotate-90" />}</View>
        <View class={slot}>
          {kind === "loading" ? (
            <Spinner size={iconSize.inline} />
          ) : kind === "failed" ? (
            <Icon icon={icon.alert} size={iconSize.inline} class="text-destructive" />
          ) : kind ? null : (
            <>
              <View class="group-aria-expanded:hidden"><Icon icon={icon.folder} size={iconSize.inline} class="text-muted-foreground" /></View>
              <View class="hidden group-aria-expanded:flex"><Icon icon={icon.folderOpen} size={iconSize.inline} class="text-muted-foreground" /></View>
            </>
          )}
        </View>
        <Text class={`line-clamp-1 flex-1 pl-1 text-sm ${kind === "failed" ? "text-destructive" : kind ? "text-muted-foreground" : "text-foreground"}`}>{entry.label}</Text>
        <If when={entry.id === home}><Text class="text-xs text-faint">Home</Text></If>
      </View>
    );
  };

  // Decided as it opens, by the input and the window (`ui/surface.ts`).
  const asSheet = untracked(() => overlayForm("form")) !== "popup";
  const canBrowse = () => hasSystemDialog(props.host);
  const toggle = (
    <Toggle
      pressed={hidden()}
      onChange={({ pressed }) => (hidden.set(pressed), reload())}
      accessibilityLabel="Hidden folders"
      tooltip={<Tip label="Hidden folders" />}
      class={`group ${controlHeight} min-w-(--control) items-center justify-center rounded-(--radius-control) border-(length:--hairline) border-border ${hover("hover:bg-hover")} ${press.fill()} ${press.give} aria-pressed:bg-selected ${focusRing}`}
    >
      <View class="group-aria-pressed:hidden"><Icon icon={icon.hide} size={iconSize.inline} class="text-muted-foreground" /></View>
      <View class="hidden group-aria-pressed:flex"><Icon icon={icon.show} size={iconSize.inline} class="text-foreground" /></View>
    </Toggle>
  );
  const add = <Button variant="primary" label="Add" accessibilityLabel={`Add ${nameOf(chosen())}`} onPress={() => choose()} />;
  const body = (
    <>
      <View class={`${controlHeight} flex-row items-center gap-3`}>
        <Text role="header" class="line-clamp-1 flex-1 text-lg font-semibold text-foreground">{`Add a workspace on ${props.host.name}`}</Text>
        {toggle}
        {asSheet ? add : null}
      </View>
      <Input
        value={typed()}
        onChange={({ value }) => (typed.set(value), reveal())}
        onSubmit={() => choose()}
        onFocus={() => pathFocused.set(true)}
        onBlur={() => pathFocused.set(false)}
        placeholder="Path"
        accessibilityLabel="Path"
        autoCapitalize="none"
        autoCorrect={false}
        // Input axis: focus only where it raises no soft keyboard (a hardware keyboard is typing, a phone's Bluetooth one too).
        autoFocus={hardwareKeyboard()}
      />
      <View
        class="min-h-48 flex-1 rounded-(--radius-control) border-(length:--hairline) border-border"
        onFocusIn={() => treeFocused.set(true)}
        onFocusOut={() => treeFocused.set(false)}
      >
        <Tree
          ref={(ref) => (tree = ref)}
          class="flex-1"
          listClass="p-1"
          items={items()}
          expanded={expanded()}
          onExpandedChange={({ expanded: next }) => expanded.set(next)}
          onExpand={({ id }) => load(id)}
          selected={selected()}
          onSelectedChange={({ selected: id }) => (selected.set(id), typed.set(id === "/" ? "/" : `${id}/`))}
          onAction={({ id }) => !noteKind(id) && choose(id)}
          itemClass={`group rounded-(--radius-control) ${hover("hover:bg-hover")} ${press.fill()} selected:bg-selected ${focusRing} ${cells ? "selected:font-bold selected:text-primary" : ""}`}
          renderItem={cells ? undefined : row}
          accessibilityLabel="Folders"
        />
      </View>
      {asSheet ? null : (
        <View class="flex-row items-center justify-end gap-2">
          <If when={canBrowse()}><Button label="Browse…" onPress={browse} class="mr-auto" /></If>
          {inDialogOrder([<Button label="Cancel" onPress={props.onClose} />, add])}
        </View>
      )}
    </>
  );
  return asSheet ? (
    <BottomSheet open onOpenChange={(open) => !open && props.onClose()} detents={["medium", "large"]} accessibilityLabel="Add a workspace">
      <View class={`flex-1 gap-3 ${inset.sheet} pb-3`}>{body}</View>
    </BottomSheet>
  ) : (
    <Dialog open onClose={props.onClose} class="m-auto h-[70%] w-full max-w-lg gap-3 rounded-(--radius) p-5" accessibilityLabel="Add a workspace">
      {body}
    </Dialog>
  );
}
