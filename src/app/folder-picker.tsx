// Picks a workspace folder on any machine: a sheet on touch screens, a dialog elsewhere. Folders are
// a tree from `/` listed from the host on first expand; the typed path and the tree follow each
// other (Tab completes, Return adds). `browseLocal` offers the system's dialog for this machine.
import { effect, keymap, signal, Text, untracked, View } from "nsh";
import { picking } from "./nav";
import { Checkbox, Sheet, Tree, type TreeEntry, type TreeItem, type TreeRef } from "nsh/base";
import { Icon } from "nsh-icon";
import { AlertCircle, Check, ChevronRight, Folder, FolderOpen } from "nsh-icon-lucide";
import { FolderPicker as SystemDialog } from "koi-folder-picker";
import type { Host } from "../host";
import { local } from "../sync/machines";
import { Button, inDialogOrder } from "../ui/button";
import { focusRing, hover } from "../ui/states";
import { controlHeight, iconSize } from "../ui/scale";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { terminal, touch } from "../lib/platform";
import { messageOf } from "../lib/errors";

const hasSystemDialog = (host: Host) => host === local && !terminal && SystemDialog.available();

/** Whether this machine's own folders can be chosen in the system's dialog: a desktop, not a terminal or touch screen. */
export const canBrowseLocal = () => !!local && hasSystemDialog(local) && !touch;

/** Adds a folder of this machine, chosen in the system's dialog from `from` (else home), as a workspace; undefined when cancelled. Without such a dialog it opens the app's picker. */
export async function browseLocal(from?: string): Promise<string | undefined> {
  if (!local) return;
  if (!canBrowseLocal()) {
    picking.set(local);
    return;
  }
  const picked = await SystemDialog.pick("Add a workspace", from ?? local.home);
  if (!picked) return;
  await local.addWorkspace(picked);
  return picked;
}

type Listing = { state: "loading" } | { state: "listed"; names: string[] } | { state: "failed"; reason: string };
/** The id of a non-folder row under `path`: its listing loading, failed or empty. */
const note = (path: string, kind: "loading" | "failed" | "empty") => `${path}\n${kind}`;
const noteKind = (id: string) => (["loading", "failed", "empty"] as const).find((kind) => id.endsWith(`\n${kind}`));

const join = (folder: string, name: string) => (folder === "/" ? `/${name}` : `${folder}/${name}`);
const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
const nameOf = (path: string) => path.split("/").filter(Boolean).at(-1) ?? "/";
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
    const parent = listings()[parentOf(path)];
    return path === "/" || (parent?.state === "listed" && parent.names.includes(nameOf(path)));
  };

  const full = () => typed().replace(/^~(?=\/|$)/, home);
  const folder = () => full().slice(0, full().lastIndexOf("/")) || "/";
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
    const opened = chain(prefix() ? parentOf(deepest) : deepest);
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
    const picked = await SystemDialog.pick("Add a workspace", folder());
    if (picked) choose(picked);
  };
  // Tab completes while the path has the focus and there is a completion; else it moves the focus on.
  const pathFocused = signal(false);
  effect(() => {
    if (!pathFocused()) return;
    untracked(() => load(folder()));
  });
  effect(() => {
    if (!pathFocused()) return;
    const next = completion();
    if (next === undefined) return;
    return keymap.bind("tab", () => (typed.set(next), reveal()), { when: "always", forFocus: true });
  });
  // Return adds while the tree has the focus.
  let unbindReturn = () => {};

  const row = (entry: TreeEntry) => {
    const kind = noteKind(entry.id);
    return (
      <View class={`${controlHeight} min-w-0 flex-1 flex-row items-center gap-1.5 pr-2`} style={{ paddingLeft: 8 + entry.depth * (touch ? 20 : 16) }}>
        {kind ? (
          <>
            <View class="w-4" />
            {kind === "loading" ? <Spinner size={iconSize.small} /> : kind === "failed" ? <Icon icon={AlertCircle} size={iconSize.small} class="text-destructive" /> : <View class="w-3.5" />}
            <Text class={`line-clamp-1 flex-1 text-sm ${kind === "failed" ? "text-destructive" : "text-muted-foreground"}`}>{entry.label}</Text>
          </>
        ) : (
          <>
            <Icon icon={ChevronRight} size={iconSize.small} class="text-faint group-aria-expanded:rotate-90" />
            <View class="group-aria-expanded:hidden"><Icon icon={Folder} size={iconSize.base} class="text-muted-foreground" /></View>
            <View class="hidden group-aria-expanded:flex"><Icon icon={FolderOpen} size={iconSize.base} class="text-muted-foreground" /></View>
            <Text class="line-clamp-1 flex-1 text-sm text-foreground">{entry.label}</Text>
            <If when={entry.id === home}><Text class="text-xs text-faint">Home</Text></If>
          </>
        )}
      </View>
    );
  };

  const body = (
    <>
      <Text class="text-lg font-semibold text-foreground">{`Add a workspace on ${props.host.name}`}</Text>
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
        autoFocus={!touch}
      />
      <View
        class="min-h-48 flex-1 rounded-(--radius-control) border border-border"
        onFocusIn={() => (unbindReturn = keymap.bind("enter", () => choose(), { forFocus: true, overFocused: true }))}
        onFocusOut={() => unbindReturn()}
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
          itemClass={`group rounded-(--radius-control) ${hover("hover:bg-hover")} selected:bg-selected ${focusRing} ${terminal ? "selected:font-bold selected:text-primary" : ""}`}
          renderItem={terminal ? undefined : row}
          accessibilityLabel="Folders"
        />
      </View>
      <View class="flex-row flex-wrap items-center gap-2">
        <Checkbox
          checked={hidden()}
          onChange={({ checked }) => (hidden.set(checked), reload())}
          class={`${controlHeight} flex-row items-center gap-2`}
          indicatorClass="size-4 items-center justify-center rounded border border-input bg-field checked:border-primary checked:bg-primary"
          indicator={<If when={hidden()}><Icon icon={Check} size={iconSize.tiny} class="text-primary-foreground" /></If>}
        >
          <Text class="text-sm text-muted-foreground">Hidden folders</Text>
        </Checkbox>
        <View class="flex-1" />
        <If when={hasSystemDialog(props.host) && !touch}><Button label="Browse…" onPress={browse} /></If>
        {inDialogOrder([
          <Button label="Cancel" onPress={props.onClose} />,
          <Button variant="primary" label="Add" accessibilityLabel={`Add ${nameOf(chosen())}`} onPress={() => choose()} />,
        ])}
      </View>
    </>
  );
  return touch ? (
    <Sheet open onOpenChange={({ open }) => !open && props.onClose()} side="bottom" detents={["medium", "large"]} grabber grabberClass="self-center h-1 w-9 rounded-full bg-border" grabberAccessibilityLabel="Sheet height" popupClass="gap-3 rounded-t-(--radius-pane) bg-popover px-4 pt-2 pb-[env(safe-area-inset-bottom)]" backdropClass="bg-scrim" accessibilityLabel="Add a workspace">
      {body}
    </Sheet>
  ) : (
    <Dialog open onClose={props.onClose} class="m-auto h-[70%] w-full max-w-lg gap-3 rounded-(--radius) border border-border bg-popover p-5 shadow-2xl" accessibilityLabel="Add a workspace">
      {body}
    </Dialog>
  );
}
