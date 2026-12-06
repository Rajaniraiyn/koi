// The main pane, beside the sidebar: one session at a time, as T3 Code and
// noop show threads. It shows the place open now (`place`): a workspace's dock
// (`panels/dock.tsx`), whose conversation is the session shown or, with none,
// the draft of a new session in the workspace worked in last (`draft.tsx`), and
// whose panels sit beside and under it, each group an island whose bar is a
// part of the window's title bar; alone in its group the conversation's tab is
// the session's header (its state, title and place) with its actions' menu.
// Before there is any workspace, the welcome (T3 Code's hero) instead.
import { computed, keymap, Text, untracked, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Toolbar, ToolbarSeparator } from "nsh/base";
import { Icon } from "nsh-icon";
import { Ellipsis, Folder, FolderOpen, FolderPlus, MessageSquareDashed, MonitorSmartphone, PanelLeftOpen, Plus, SquarePen } from "nsh-icon-lucide";
import type { Host } from "../host";
import { hosts } from "../sync/machines";
import { Conversation } from "../conversation/conversation";
import { PanelDock } from "../panels/dock";
import { runSessionAction, sessionActions } from "../sidebar/actions";
import { addWorkspace, draftTarget, isScratch, newSession, startScratch, stateOf, type Target, targetName } from "../sidebar/model";
import { kindOf, kinds } from "../sidebar/machine";
import { StateMark } from "../sidebar/state-mark";
import { Button, IconButton } from "../ui/button";
import { Menu, MenuTrigger } from "../ui/menu";
import { iconSize } from "../ui/scale";
import { insetPanes, paneClass, paneTop, TitleBar } from "../ui/title-bar";
import { island, phone, touch } from "../lib/platform";
import { Draft } from "./draft";
import { keys } from "./keys";
import { pairingDialog, shown, sidebarDocked, toggleSidebar } from "./nav";
import { shareAnchor } from "./share";

/** The window's own controls at the start of its title bar while the sidebar is hidden or collapsed: its toggle and New session. */
function Leading() {
  return (
    <If when={!sidebarDocked()}>
      <Toolbar accessibilityLabel="Sidebar" class="items-center gap-0.5">
        <IconButton icon={PanelLeftOpen} label="Show sidebar" shortcut={keys.sidebar} onPress={toggleSidebar} />
        <IconButton icon={SquarePen} label="New session" shortcut={keys.newSession} onPress={newSession} />
        <ToolbarSeparator class="mx-1 h-4 w-px bg-line" />
      </Toolbar>
    </If>
  );
}

/** Where a session runs: its workspace's folder, then its machine. */
function Breadcrumb(props: { target: Target }) {
  return (
    <View class="min-w-0 shrink-0 flex-row items-center gap-1.5">
      <Icon icon={props.target.scratch ? MessageSquareDashed : Folder} size={iconSize.small} class="text-faint" />
      <Text class="line-clamp-1 shrink text-sm text-muted-foreground">{targetName(props.target)}</Text>
      <Text class="text-sm text-faint">·</Text>
      <Icon icon={kinds[kindOf(props.target.host)].icon} size={iconSize.small} class="text-faint" />
      <Text class="line-clamp-1 shrink-2 text-sm text-faint">{props.target.host.name}</Text>
    </View>
  );
}

/**
 * The session's header, its conversation's tab alone in its bar: its state (unread is moot: it is being read), title
 * and place; the draft's "New session". Shares asked for without a place of their own point at it.
 */
function SessionHeader(props: { host: Host; id?: string }) {
  const info = () => props.host.sessions().find((session) => session.id === props.id);
  const state = () => {
    const session = info();
    return session ? stateOf(props.host, session) : "idle";
  };
  return (
    <View ref={shareAnchor()} class="min-w-0 flex-row items-center gap-2.5">
      <If when={state() !== "idle" && state() !== "unread"}>
        <StateMark state={state()} />
      </If>
      <Text class="line-clamp-1 min-w-0 shrink text-sm font-semibold text-foreground">{props.id ? (info()?.title ?? "Session") : "New session"}</Text>
      <If when={info()}>{(session) => <Breadcrumb target={{ host: props.host, path: session().workspace, scratch: isScratch(props.host, session().workspace) }} />}</If>
    </View>
  );
}

/** The session's actions, in its conversation's bar: a share points at this trigger. */
function SessionActions(props: { host: Host; id: string }) {
  return (
    <Menu
      items={sessionActions}
      onSelect={(id, anchor) => {
        const session = props.host.sessions().find((each) => each.id === props.id);
        if (session) void runSessionAction(props.host, session, id, anchor);
      }}
      accessibilityLabel="Session actions"
      trigger={<MenuTrigger icon={Ellipsis} accessibilityLabel="Session actions" />}
    />
  );
}

/**
 * The main pane's row of the window's title bar where it has no dock (the welcome): nsh's `TitleBar`, the platform's
 * height, the window's controls' room where it overlaps them. Phones have none: their page's header (`PhoneHome`).
 */
function Bar() {
  if (phone) return null;
  return (
    <TitleBar inset={island} class="border-b border-line">
      <Leading />
      <View class="flex-1" />
    </TitleBar>
  );
}

/** An empty state's message: a mark, what is missing, what it is for, and what to do. */
function Empty(props: { icon: string; title: string; detail: string; children: JSX.Element }) {
  return (
    <View class="flex-1">
      <Bar />
      <View class="m-auto w-full max-w-md items-center px-8 pb-12">
        <View class="mb-5 size-12 items-center justify-center rounded-(--radius) border border-border bg-card shadow-xs">
          <Icon icon={props.icon} size={iconSize.base} class="text-muted-foreground" />
        </View>
        <Text role="header" class="text-center text-xl font-semibold tracking-tight text-foreground">{props.title}</Text>
        <Text class="mt-2 text-center text-sm leading-relaxed text-muted-foreground">{props.detail}</Text>
        <View class="mt-6 flex-row flex-wrap justify-center gap-2">{props.children}</View>
        <If when={!touch}>
          <Text class="mt-8 text-center text-xs text-faint">{`${keymap.label(keys.palette)} searches sessions and runs commands`}</Text>
        </If>
      </View>
    </View>
  );
}

/** No workspace anywhere yet (T3 Code's hero), or no machine to run agents on. */
function Welcome() {
  return (
    <If
      when={hosts().length}
      else={
        <Empty icon={MonitorSmartphone} title="Add a machine" detail="Claude Code and Codex run on a desktop with Koi. Add one to drive its agents from this device.">
          <Button variant="primary" icon={Plus} label="Add a machine…" onPress={() => pairingDialog.set("connect")} />
        </Empty>
      }
    >
      <Empty icon={FolderOpen} title="What should we work on?" detail="Add a project folder to run Claude Code and Codex in it, or start a session without one.">
        <Button variant="primary" icon={FolderPlus} label="Add workspace…" accessibilityLabel="Add workspace" onPress={addWorkspace} />
        <Button icon={MessageSquareDashed} label="Start without a workspace" onPress={() => void startScratch()} />
      </Empty>
    </If>
  );
}

/** The dock on screen: the session shown and its workspace, or the draft's workspace; none before there is a workspace. */
type Place = { host: Host; workspace: string; session?: string; target?: Target };

function place(): Place | undefined {
  const open = shown();
  if (open) {
    const workspace = open.host.sessions().find((session) => session.id === open.id)?.workspace;
    return workspace === undefined ? undefined : { host: open.host, workspace, session: open.id };
  }
  const target = draftTarget();
  return target && { host: target.host, workspace: target.path, target };
}

/** The workspace's dock: its conversation the session shown, or the draft. */
function WorkspaceDock(props: { host: Host; workspace: string }) {
  // The place shown while it is this workspace's, kept as it was once another workspace shows (this dock goes then).
  let last = untracked(place);
  const here = computed(() => {
    const at = place();
    if (at?.host === props.host && at.workspace === props.workspace) last = at;
    return last;
  });
  const session = () => here()?.session;
  const target = () => here()?.target;
  return (
    <PanelDock
      host={props.host}
      workspace={props.workspace}
      session={session()}
      title={session() ? (props.host.sessions().find((info) => info.id === session())?.title ?? "Session") : "New session"}
      header={() => <SessionHeader host={props.host} id={session()} />}
      actions={() => <If when={session()}>{(id) => <SessionActions host={props.host} id={id()} />}</If>}
      leading={() => <Leading />}
      // One conversation at a time: another session (or the draft) in its place is a conversation of its own.
      conversation={() => (
        <View class="flex-1 bg-background">
          {session() ? <Conversation host={props.host} id={untracked(session) ?? ""} /> : null}
          <If when={session() ? undefined : target()}>{(draft) => <Draft target={draft()} />}</If>
        </View>
      )}
    />
  );
}

export function Workspace() {
  /** The dock's workspace, by machine id and path: another is another dock, its own panels in their places. */
  const where = computed(() => {
    const at = place();
    return at && `${at.host.id}\n${at.workspace}`;
  });
  return (
    <View class="flex-1">
      <If
        when={where()}
        else={
          <View class={`flex-1 ${paneClass()}`} style={{ marginTop: insetPanes() ? paneTop() : 0 }}>
            <Welcome />
          </View>
        }
      >
        {(key) => (
          <View class="flex-1">
            {key() && untracked(() => {
              const at = place();
              return at ? <WorkspaceDock host={at.host} workspace={at.workspace} /> : null;
            })}
          </View>
        )}
      </If>
    </View>
  );
}
