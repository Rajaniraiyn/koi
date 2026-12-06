// The sidebar: each machine, its workspaces and their sessions, as T3 Code
// groups threads by project, in noop's rows. A row's other actions are in its
// context menu (right-click, or long-press on touch). A search field at the top
// narrows the sessions by title, once there are sessions to narrow; Escape
// clears it, and again hands the focus back to the composer.
import { cleanup, Clipboard, computed, effect, type InputRef, keymap, platform, Scroll, signal, Storage, Text, View } from "nsh";
import { Button as BaseButton, Input, Toolbar } from "nsh/base";
import { Icon } from "nsh-icon";
import {
  Copy,
  Folder,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  Laptop,
  Link,
  MessageSquareDashed,
  MonitorSmartphone,
  PanelLeft,
  RotateCw,
  Search,
  Server,
  Settings,
  Share,
  SquarePen,
  Trash2,
  Unlink,
  WifiOff,
  X,
} from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { type Host, scratchPath, type SessionInfo } from "../host";
import { draftOf } from "../drafts";
import { forget, hosts, local, machines, reconnect, servingMachine, webStatus } from "../machines";
import { keys } from "../components/command-palette";
import { browseLocal, canBrowseLocal } from "../components/folder-picker";
import { closeDrawer, closeSession, drawer, isOpen, isUnread, openSession, openSettings, pairingDialog, phone, picking, search, shown, toggleSidebar, touch } from "../nav";
import { settingsOpen } from "../settings";
import { shareSession } from "../share";
import { Button } from "../ui/button";
import { IconButton, Tip } from "../ui/icon-button";
import { ContextMenu } from "../ui/menu";
import { rowHeight, SidebarRow } from "../ui/row";
import { focusRing } from "../ui/focus-ring";
import { focusComposer } from "../focus";
import { Spinner } from "../ui/spinner";
import { ago, fullTime } from "../ui/age";
import { terminal } from "../ui/glyph";
import { confirm } from "../ui/confirm";
import { TitleBar } from "../ui/title-bar";
import { iconSize, small } from "../ui/scale";
import { SwipeRow } from "../ui/swipe-row";
import { notify } from "../ui/toast";

export const folderName = (path: string) => path.split("/").filter(Boolean).pop() ?? path;
/** Sessions a workspace lists before "Show more". */
const shownAtFirst = 6;

export type SessionState = "approval" | "working" | "failed" | "unread" | "idle";
/** What a session is doing, most urgent first: waiting on an approval, working, failed, finished unseen. */
export function stateOf(host: Host, session: SessionInfo): SessionState {
  if (session.waiting) return "approval";
  if (session.status === "submitted" || session.status === "streaming") return "working";
  if (session.status === "error") return "failed";
  if (isUnread(host, session.id)) return "unread";
  return "idle";
}
export const stateLabels: Record<SessionState, string> = { approval: "Needs approval", working: "Working", failed: "Failed", unread: "Finished", idle: "" };

const stateDots: Record<SessionState, string> = { approval: "bg-warn", failed: "bg-destructive", unread: "bg-primary", working: "bg-info", idle: "" };
const stateTexts: Record<SessionState, string> = { approval: "text-warn", failed: "text-destructive", unread: "text-primary", working: "text-info", idle: "" };
/** The states as a terminal's characters: its 16 colors draw warn and primary the same yellow, so the shape tells them apart. */
const stateGlyphs: Record<SessionState, string> = { approval: "!", failed: "✕", unread: "●", working: "", idle: "" };

/** A session's state as its row's mark: a spinner while it works, else a dot in the state's color (a terminal's glyph). */
export function StateMark(props: { state: SessionState }) {
  return (
    <If when={props.state === "working"} else={
      <If when={props.state !== "idle"}>
        <If
          when={terminal}
          else={<View accessibilityLabel={stateLabels[props.state]} class={`size-2 rounded-full ${stateDots[props.state]}`} />}
        >
          <Text accessibilityLabel={stateLabels[props.state]} class={`font-bold ${stateTexts[props.state]}`}>{stateGlyphs[props.state]}</Text>
        </If>
      </If>
    }>
      <Spinner size={iconSize.small} class="text-info" label="Working" />
    </If>
  );
}

/** Copies `path`, and says so. */
export const copyPath = (path: string) => void Clipboard.writeText(path).then(() => notify("Path copied"));

/** Deletes `session` and its conversation from its machine, once confirmed. */
export async function deleteSession(host: Host, session: SessionInfo) {
  if (!(await confirm(`Delete “${session.title}”?`, "Delete", "Its conversation is deleted from the machine."))) return;
  closeSession(host, session.id);
  await host.removeSession(session.id);
}

/** A session's actions: its row's context menu and the session bar's menu. */
export const sessionActions = [
  { id: "new", label: "New session in this workspace", icon: SquarePen },
  { id: "copy", label: "Copy workspace path", icon: Copy },
  { id: "share", label: "Share transcript", icon: Share },
  { id: "delete", label: "Delete session…", icon: Trash2, destructive: true, separated: true },
] as const;
export function runSessionAction(host: Host, session: SessionInfo, id: (typeof sessionActions)[number]["id"]) {
  if (id === "delete") return deleteSession(host, session);
  if (id === "copy") return copyPath(session.workspace);
  if (id === "share") return shareSession(host, session).catch((error) => notify(error instanceof Error ? error.message : String(error)));
  return startIn({ host, path: session.workspace, scratch: isScratch(host, session.workspace) });
}

/** Workspaces folded shut, by machine and path; kept on this device. */
const collapsed = signal<string[]>([]);
Storage.getItem("collapsed").then((saved) => saved && collapsed.set(JSON.parse(saved)));
const groupKey = (host: Host, path: string) => `${host.name}\n${path}`;
function toggleCollapsed(key: string) {
  collapsed.set(collapsed().includes(key) ? collapsed().filter((other) => other !== key) : [...collapsed(), key]);
  void Storage.setItem("collapsed", JSON.stringify(collapsed()));
}

/** Where a new session goes: a machine's workspace, or its scratch folder (no workspace). */
export type Target = { host: Host; path: string; scratch?: boolean };
const isScratch = (host: Host, path: string) => path === scratchPath(host.home);

/** The workspace worked in last, on any machine: its latest session's, else the first one listed. */
export function recentWorkspace(): Target | undefined {
  const latest = hosts()
    .flatMap((host) => host.sessions().filter((session) => host.workspaces().includes(session.workspace) || isScratch(host, session.workspace)).map((session) => ({ host, session })))
    .sort((a, b) => (b.session.updated ?? 0) - (a.session.updated ?? 0))[0];
  if (latest) return { host: latest.host, path: latest.session.workspace, scratch: isScratch(latest.host, latest.session.workspace) };
  const host = hosts().find((each) => each.workspaces().length);
  return host && { host, path: host.workspaces()[0] };
}
export const recentName = () => {
  const recent = recentWorkspace();
  return recent && (recent.scratch ? "No workspace" : folderName(recent.path));
};

/** Where the new-session draft sends, when chosen; else the workspace worked in last. */
const chosenTarget = signal<Target>();
/** One object per machine and path, so the draft is kept while its target stays the same. */
const targetCache = new Map<string, Target>();
export const draftTarget = computed(() => {
  const chosen = chosenTarget();
  const live = chosen && chosen.host.connected?.() !== false && (chosen.scratch || chosen.host.workspaces().includes(chosen.path));
  const target = live ? chosen : recentWorkspace();
  if (!target) return undefined;
  const key = groupKey(target.host, target.path);
  const cached = targetCache.get(key);
  if (cached?.host === target.host) return cached;
  targetCache.set(key, target);
  return target;
});
export const chooseTarget = (target: Target) => chosenTarget.set(target);

/**
 * A new session in `target`, as T3 Code starts a thread: the draft (the main pane, a phone's first page, with nothing
 * open), which makes the session when its first prompt is sent.
 */
export function startIn(target: Target) {
  chooseTarget(target);
  settingsOpen.set(false);
  shown.set(undefined);
  closeDrawer();
}

/** A new session where the one shown is, else in the workspace worked in last; with none yet, asks for one. */
export function newSession() {
  const current = shown();
  const info = current?.host.sessions().find((session) => session.id === current.id);
  const target = current && info ? { host: current.host, path: info.workspace, scratch: isScratch(current.host, info.workspace) } : draftTarget();
  if (target) return startIn(target);
  addWorkspace();
}
/** The machine a new workspace or scratch session goes on: this one, else the first connected. */
const firstHost = () => hosts()[0];
/**
 * Adds a workspace on `host`: this desktop's folders in the system's dialog (NSOpenPanel, IFileDialog, the XDG
 * portal), another machine's (or a terminal's) in the folder picker's tree, which also stands in when the dialog fails.
 */
export function addWorkspaceOn(host: Host) {
  if (host !== local || !canBrowseLocal()) return picking.set(host);
  browseLocal(host.home).catch(() => picking.set(host));
}
export const addWorkspace = () => {
  const host = firstHost();
  if (host) addWorkspaceOn(host);
};

/** Forgets a paired machine, once confirmed: its sessions leave the sidebar until it is paired again. */
export async function forgetMachine(address: string, name = address) {
  if (await confirm(`Forget ${name}?`, "Forget", "Pair again with a new code from that desktop.")) forget(address);
}
export function startScratch() {
  const host = firstHost();
  if (host) return startIn({ host, path: scratchPath(host.home), scratch: true });
}

/** Whether `session`'s title has what the search field holds. */
const matches = (session: SessionInfo) => !search().trim() || session.title.toLowerCase().includes(search().trim().toLowerCase());

/** The machines the sidebar lists now: what "No sessions match" looks through. */
const listed = signal<Host[]>([]);
const NoMatch = () => (
  <If when={!!search().trim() && !listed().some((host) => host.sessions().some(matches))}>
    <Text class="px-2.5 pt-4 text-sm text-faint">{`No sessions match “${search().trim()}”`}</Text>
  </If>
);

/**
 * Whether the sidebar names machines: only once there is more than one (this one and a paired one, or two paired). With
 * one machine its heading is noise: workspaces and their sessions start at the top.
 */
const several = () => (local ? 1 : 0) + machines().length > 1;

/** A pull on a touch screen reconnects the paired machines that are offline (the sessions of those connected are live already). */
const refreshing = signal(false);
async function refresh() {
  refreshing.set(true);
  await Promise.allSettled(machines().filter((machine) => !machine.host || machine.host.connected?.() === false).map((machine) => reconnect(machine.address)));
  refreshing.set(false);
}

export function Machines() {
  return (
    <Scroll class="flex-1" contentClass="px-2 pb-3" keyboardDismissMode={platform.os === "ios" ? "interactive" : platform.os === "android" ? "on-drag" : undefined} refreshing={refreshing()} onRefresh={touch && machines().length ? refresh : undefined}>
      <If when={local}>{(host) => <Machine host={host()} />}</If>
      <Each of={machines()}>
        {(machine) => (
          <If
            when={machine().host}
            else={
              <View>
                <ContextMenu items={[{ id: "forget", label: "Forget this machine…", icon: Unlink, destructive: true }]} onSelect={() => void forgetMachine(machine().address)}>
                  <SideHeading title={machine().address} icon={machine().error ? WifiOff : Server} />
                </ContextMenu>
                <If
                  when={machine().error || servingMachine}
                  else={
                    <View class={`${rowHeight} flex-row items-center gap-2.5 px-2.5`}>
                      <Spinner size={iconSize.small} class="text-faint" />
                      <Text class="text-sm text-faint">Connecting…</Text>
                    </View>
                  }
                >
                  <SidebarRow onPress={() => reconnect(machine().address).catch(() => {})} accessibilityLabel={`Reconnect to ${machine().address}`}>
                    <Icon icon={RotateCw} size={iconSize.small} class="text-faint" />
                    <Text class="line-clamp-1 flex-1 text-sm text-faint">
                      {servingMachine ? webStatus() : "Offline · Reconnect"}
                    </Text>
                  </SidebarRow>
                </If>
              </View>
            }
          >
            {(host) => <Machine host={host()} onForget={() => void forgetMachine(machine().address, host().name)} />}
          </If>
        )}
      </Each>
      <NoMatch />
      <If when={!local && machines().length === 0}>
        <SideEmpty
          icon={MonitorSmartphone}
          title="No machines yet"
          text="Pair with a desktop running Koi to drive its agents from here."
          action={<Button variant="secondary" icon={Link} label="Connect to a machine" onPress={() => pairingDialog.set("connect")} />}
        />
      </If>
    </Scroll>
  );
}

/** An empty state in the sidebar: an icon, what is missing and what to do. */
function SideEmpty(props: { icon: string; title: string; text: string; action?: JSX.Element }) {
  return (
    <View class="mx-1 mt-2 items-start gap-1 rounded-(--radius) border border-dashed border-sidebar-border p-3.5">
      <Icon icon={props.icon} size={iconSize.base} class="text-faint" />
      <Text class="pt-1 text-sm font-medium text-sidebar-foreground">{props.title}</Text>
      <Text class="text-sm text-muted-foreground">{props.text}</Text>
      <If when={props.action}>
        <View class="pt-2">{props.action}</View>
      </If>
    </View>
  );
}

/** Filters the sessions by title: there once a listed machine has sessions (or while it holds a search). */
function SearchField() {
  const any = () => !!search() || listed().some((host) => host.sessions().length);
  let input: InputRef | undefined;
  // While it has the focus, Escape clears it, then (empty) leaves it for the composer.
  const focused = signal(false);
  effect(() => {
    if (!focused()) return;
    return keymap.bind(
      "escape",
      () => {
        if (search()) return search.set("");
        input?.blur();
        focusComposer();
      },
      { when: "always", overFocused: true },
    );
  });
  return (
    <If when={any()}>
      <View class={`mx-2 mb-1 ${small} flex-row items-center gap-2 rounded-(--radius-control) bg-hover px-2.5`}>
        <Icon icon={Search} size={iconSize.small} class="text-faint" />
        <Input
          ref={(ref) => (input = ref)}
          value={search()}
          onChange={({ value }) => search.set(value)}
          onFocus={() => focused.set(true)}
          onBlur={() => focused.set(false)}
          placeholder="Search sessions"
          accessibilityLabel="Search sessions"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          class="h-full flex-1 bg-transparent text-sm text-sidebar-foreground placeholder:text-faint"
        />
        <If when={search()}>
          <IconButton small icon={X} label="Clear search" onPress={() => search.set("")} />
        </If>
      </View>
    </If>
  );
}

/**
 * The desktop's sidebar: its title bar row (the app's name and its actions, beside macOS's traffic lights), the search
 * field, the workspaces and their sessions, and Settings at its foot. It has no fill of its own: it sits on the window's
 * base (the system's sidebar material, or the theme's sidebar color), or on the drawer's (`floating`: its row is the
 * main pane's, level with it).
 */
export function Sidebar(props: { floating?: boolean; children?: JSX.Element }) {
  return (
    <View class="flex-1">
      <TitleBar floating={props.floating}>
        <Text class="flex-1 pl-2 text-sm font-semibold tracking-tight text-sidebar-foreground">Koi</Text>
        <Toolbar accessibilityLabel="Sidebar" class="items-center gap-0.5">
          <IconButton icon={SquarePen} label="New session" shortcut={keys.newSession} onPress={newSession} />
          <IconButton icon={PanelLeft} label={drawer() ? "Close sidebar" : "Hide sidebar"} shortcut={keys.sidebar} onPress={toggleSidebar} />
        </Toolbar>
      </TitleBar>
      <SearchField />
      {props.children ? (
        <>
          {props.children}
          <NoMatch />
        </>
      ) : (
        <Machines />
      )}
      <View class="border-t border-sidebar-border p-2">
        <SidebarRow selected={settingsOpen()} onPress={() => openSettings()} accessibilityLabel="Settings">
          <Icon icon={Settings} size={iconSize.base} class="text-muted-foreground" />
          <Text class="flex-1 text-sm text-sidebar-foreground">Settings</Text>
          <If when={!touch}>
            <Text class="text-xs text-faint">{keymap.label(keys.settings)}</Text>
          </If>
        </SidebarRow>
      </View>
    </View>
  );
}

/** A machine's heading, shown only when there are several: small and muted, its action at the end. */
function SideHeading(props: { title: string; icon: string; action?: JSX.Element }) {
  return (
    <View class={`${small} mt-2 flex-row items-center gap-2.5 pr-1 pl-2.5`}>
      <Icon icon={props.icon} size={iconSize.small} class="text-faint" />
      <Text class="line-clamp-1 flex-1 text-xs font-semibold tracking-wide text-faint">{props.title}</Text>
      {props.action}
    </View>
  );
}

export function Machine(props: { host: Host; onForget?: () => void }) {
  const host = props.host;
  const scratch = () => scratchPath(host.home);
  const hasScratch = () => host.sessions().some((session) => session.workspace === scratch());
  const offline = () => host.connected?.() === false;
  listed.update((all) => [...all, host]);
  cleanup(() => listed.update((all) => all.filter((each) => each !== host)));
  return (
    <View>
      <If when={several() || offline()}>
        <ContextMenu items={props.onForget ? [{ id: "forget", label: "Forget this machine…", icon: Unlink, destructive: true }] : []} onSelect={() => props.onForget?.()}>
          <SideHeading
            title={offline() ? `${host.name} · offline` : host.name}
            icon={offline() ? WifiOff : host === local ? Laptop : Server}
            action={<IconButton small icon={FolderPlus} label={`Add a workspace on ${host.name}`} onPress={() => addWorkspaceOn(host)} />}
          />
        </ContextMenu>
      </If>
      <Each of={host.workspaces()}>{(path) => <WorkspaceGroup host={host} path={path()} />}</Each>
      <If when={hasScratch()}>
        <WorkspaceGroup host={host} path={scratch()} scratch />
      </If>
      {/* A first run: the machine is there, nothing to list on it yet. */}
      <If when={!offline() && !host.workspaces().length && !hasScratch() && !search().trim()}>
        <SideEmpty
          icon={FolderPlus}
          title="No workspaces yet"
          text={`Add a folder${several() ? ` on ${host.name}` : ""} to start sessions in it.`}
          // One machine: the main pane's welcome already offers it; several: this machine's own.
          action={several() ? <Button variant="secondary" icon={FolderPlus} label="Add workspace…" accessibilityLabel={`Add workspace on ${host.name}`} onPress={() => addWorkspaceOn(host)} /> : undefined}
        />
      </If>
    </View>
  );
}

/**
 * A workspace: a light label over its latest sessions (T3 Code's project, noop's section heading), not a row of its
 * own. Pressed, it folds them away; hovered, it offers a new session in it.
 */
function WorkspaceGroup(props: { host: Host; path: string; scratch?: boolean }) {
  const host = props.host;
  const name = props.scratch ? "No workspace" : folderName(props.path);
  const key = groupKey(host, props.path);
  const searching = () => !!search().trim();
  const open = () => searching() || !collapsed().includes(key);
  const all = signal(false);
  const sessions = () => host.sessions().filter((session) => session.workspace === props.path && matches(session)).sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
  const visible = () => (all() || searching() ? sessions() : sessions().slice(0, shownAtFirst));
  /** Folded, the most urgent state of its sessions shows on its label. */
  const folded = () => (open() ? "idle" : (["approval", "working", "failed", "unread"] as const).find((state) => sessions().some((session) => stateOf(host, session) === state)) ?? "idle");
  const start = () => startIn({ host, path: props.path, scratch: props.scratch });
  /** Where the new-session draft shown now sends. */
  const drafting = () => !shown() && !settingsOpen() && draftTarget()?.host === host && draftTarget()?.path === props.path;
  const newLabel = props.scratch ? "New session without a workspace" : `New session in ${name}`;
  const items = [
    { id: "new", label: "New session", icon: SquarePen },
    { id: "copy", label: "Copy path", icon: Copy },
    ...(props.scratch ? [] : [{ id: "remove", label: "Remove workspace", icon: FolderMinus, destructive: true, separated: true }]),
  ] as const;
  const choose = async (id: (typeof items)[number]["id"]) => {
    if (id === "new") return start();
    if (id === "copy") return copyPath(props.path);
    if (await confirm(`Remove ${name}?`, "Remove", "Its sessions stay on the machine; the folder is not touched.")) await host.removeWorkspace(props.path);
  };
  return (
    <If when={!searching() || sessions().length}>
      <View class="pt-2">
        <ContextMenu items={items} onSelect={choose}>
          <View class={`group ${small} flex-row items-center rounded-(--radius-control) pr-1`}>
            <BaseButton
              onPress={() => toggleCollapsed(key)}
              expanded={open()}
              selected={drafting()}
              accessibilityLabel={open() ? `Collapse ${name}` : `Expand ${name}`}
              class={`h-full min-w-0 flex-1 flex-row items-center gap-2.5 rounded-(--radius-control) pl-2.5 selected:bg-selected ${focusRing}`}
            >
              {/* In the rows' mark column: the folder, open while its sessions show. */}
              <View class="w-4 items-center">
                <Icon icon={props.scratch ? MessageSquareDashed : open() ? FolderOpen : Folder} size={iconSize.small} class="text-faint group-hover:text-muted-foreground" />
              </View>
              <Text class={`line-clamp-1 shrink text-xs font-semibold ${drafting() ? "text-sidebar-foreground" : "text-muted-foreground"} group-hover:text-sidebar-foreground`}>{name}</Text>
              <View class="flex-1" />
              <If when={folded() !== "idle"}>
                <StateMark state={folded()} />
              </If>
              <If when={!open() && sessions().length}>
                <Text class="text-xs text-faint">{String(sessions().length)}</Text>
              </If>
            </BaseButton>
            <IconButton small icon={SquarePen} label={newLabel} onPress={start} class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" />
          </View>
        </ContextMenu>
        <If when={open()}>
          <Each of={visible()} key={(session) => session.id}>
            {(session) => <SessionRow host={host} session={session} />}
          </Each>
          <If when={!searching() && sessions().length > shownAtFirst}>
            <SidebarRow onPress={() => all.set(!all())}>
              <View class="w-4" />
              <Text class="text-xs text-faint">{all() ? "Show less" : `Show ${sessions().length - shownAtFirst} more`}</Text>
            </SidebarRow>
          </If>
        </If>
      </View>
    </If>
  );
}

/** A session's row: its state's mark (or a pencil for an unsent draft), its title (or that draft) and its age. */
function SessionRow(props: { host: Host; session: () => SessionInfo }) {
  const host = props.host;
  const session = props.session;
  const draft = () => draftOf(host, session().id).split("\n")[0]?.trim() ?? "";
  const untitled = () => session().title === "New session";
  const selected = () => isOpen(host, session().id);
  const state = () => stateOf(host, session());
  return (
    <ContextMenu items={sessionActions} onSelect={(id) => runSessionAction(host, session(), id)}>
      <SwipeRow label="Delete" icon={Trash2} onAction={() => void deleteSession(host, session())}>
        <SidebarRow selected={selected()} onPress={() => openSession(host, session().id)}>
          <View class="w-4 items-center justify-center">
            <If
              when={state() !== "idle"}
              else={
                <If when={draft()}>
                  <Icon icon={SquarePen} size={iconSize.tiny} label="Draft" class="text-faint" />
                </If>
              }
            >
              <StateMark state={state()} />
            </If>
          </View>
          <Text
            class={`line-clamp-1 flex-1 text-sm ${untitled() ? "text-faint" : selected() || state() === "unread" ? "text-sidebar-foreground" : "text-sidebar-foreground/85"} ${selected() || state() === "unread" ? "font-medium" : ""}`}
          >
            {untitled() && draft() ? draft() : session().title}
          </Text>
          <If
            when={state() === "approval"}
            else={
              <If when={ago(session().updated)}>
                {(age) => (
                  <View tooltip={<Tip label={fullTime(session().updated)} />}>
                    <Text class="text-xs text-faint">{age()}</Text>
                  </View>
                )}
              </If>
            }
          >
            <Text class="text-xs font-medium text-warn">{stateLabels.approval}</Text>
          </If>
        </SidebarRow>
      </SwipeRow>
    </ContextMenu>
  );
}
