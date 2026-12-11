// The main pane: the dock of the workspace open now, whose conversation is the session shown or
// the draft of a new session; the welcome before there is any workspace.
import { prefetchNeighbours } from "./commands";
import { computed, signal, Text, untracked, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Toolbar, ToolbarSeparator } from "nsh/base";
import type { Host } from "../host";
import { sessionOf } from "../host/session-table";
import { hosts } from "./machines";
import { Conversation } from "../conversation/conversation";
import { SessionUsageDialog } from "../conversation/usage";
import { SessionHover, SessionPreview } from "./session-details";
import { PanelDock } from "../panels/dock";
import { runSessionAction, sessionActions } from "../sidebar/actions";
import { addWorkspace, draftId, draftTarget, newSession, startScratch, stateOf, type Target } from "../sidebar/model";
import { StateMark } from "../sidebar/state-mark";
import { Button, IconButton } from "../ui/button";
import { Menu, MenuTrigger } from "../ui/menu";
import { gap, inactive, islands, paneClass, TitleBar } from "../ui/title-bar";
import { hardwareKeyboard } from "../lib/input";
import { Empty } from "../ui/empty";
import { stacked } from "../ui/space";
import { Draft } from "./draft";
import { keyOf, labelOf } from "../lib/keys";
import { pairingDialog, shown } from "./nav";
import { pressSidebar, sidebarDocked } from "../ui/sidebar-layout";
import { shareAnchor } from "./share";
import { conversationBackground } from "../theme/preferences";
import * as icon from "../ui/icon";

/** The title bar's leading controls while the sidebar is not docked. */
function Leading() {
  return (
    <If when={!sidebarDocked()}>
      <Toolbar accessibilityLabel="Sidebar" class="items-center gap-(--bar-gap)">
        <IconButton kind="bar" icon={icon.showSidebar} label="Show sidebar" shortcut={keyOf("koi::ToggleSidebar")} onPress={pressSidebar} />
        <IconButton kind="bar" icon={icon.newChat} label="New session" shortcut={keyOf("koi::NewSession")} onPress={newSession} />
        <ToolbarSeparator class="h-(--icon-bar) w-px bg-line" />
      </Toolbar>
    </If>
  );
}

/** The conversation's compact header and fallback share anchor. */
function SessionHeader(props: { host: Host; id?: string }) {
  const info = () => (props.id === undefined ? undefined : sessionOf(props.host, props.id));
  const state = () => {
    const session = info();
    return session ? stateOf(props.host, session) : "idle";
  };
  const dim = inactive("title");
  const title = () => props.id ? (info()?.title ?? "Session") : "New session";
  const label = () => (
    <View testID="session-title" class="min-w-0 shrink flex-row items-center gap-2">
      <If when={state() !== "idle" && state() !== "unread"}>
        <StateMark state={state()} hint={false} />
      </If>
      <Text class={`line-clamp-1 min-w-0 shrink text-sm font-semibold text-foreground ${dim()}`}>{title()}</Text>
    </View>
  );
  return (
    <View ref={shareAnchor()} class="min-w-0 shrink flex-row">
      <If when={info()} else={label()}>
        {(session) => <SessionPreview host={props.host} session={session()} title={title()} trigger={label()} />}
      </If>
    </View>
  );
}

function SessionActions(props: { host: Host; id: string }) {
  const usage = signal(false);
  const usageAction = { id: "usage", label: "Session usage", icon: icon.usage } as const;
  return (
    <>
      <Menu
        items={props.host.usage ? [usageAction, ...sessionActions] : sessionActions}
        refocus={(chosen) => chosen !== "usage"}
        onSelect={(id, anchor) => {
          if (id === "usage") return void usage.set(true);
          const session = untracked(() => sessionOf(props.host, props.id));
          if (session) void runSessionAction(props.host, session, id, anchor);
        }}
        accessibilityLabel="Session actions"
        trigger={<MenuTrigger kind="bar" icon={icon.more} accessibilityLabel="Session actions" />}
      />
      <If when={usage()}><SessionUsageDialog host={props.host} session={props.id} onClose={() => usage.set(false)} /></If>
    </>
  );
}

/** The band's row over the welcome, which has no dock. A stacked window has none: the shell's header is its bar. */
function Bar() {
  return (
    <If when={!stacked()}>
      <TitleBar class={islands() ? "" : "border-b-(length:--hairline) border-line"}>
        <Leading />
        <View class="flex-1" />
      </TitleBar>
    </If>
  );
}

/** With a keyboard at hand, how to reach everything else. */
const paletteNote = () => {
  const label = hardwareKeyboard() ? labelOf("koi::Palette") : undefined;
  return label && `${label} searches sessions and runs commands`;
};

/** The welcome's pane: the band's row on the ground, the welcome an island under it. */
function WelcomePane(props: { icon: string; title: string; detail: string; children: JSX.Element }) {
  return (
    <View class={`flex-1 ${islands() ? "" : "bg-background"}`}>
      <Bar />
      <View testID="island" desktop={{ windowDrag: false }} class={`flex-1 ${paneClass()}`} style={{ marginRight: gap(), marginBottom: gap() }}>
        <Empty size="hero" {...props} note={paletteNote()} />
      </View>
    </View>
  );
}

/** Shown with no workspace anywhere yet, or no machine to run agents on. */
function Welcome() {
  return (
    <If
      when={hosts().length}
      else={
        <WelcomePane icon={icon.devices} title="Add a machine" detail="Claude Code and Codex run on a desktop with Koi. Add one to drive its agents from this device.">
          <Button variant="primary" icon={icon.add} label="Add a machine…" onPress={() => pairingDialog.set("connect")} />
        </WelcomePane>
      }
    >
      <WelcomePane icon={icon.folderOpen} title="What should we work on?" detail="Add a project folder to run Claude Code and Codex in it, or start a session without one.">
        <Button variant="primary" icon={icon.addFolder} label="Add workspace…" accessibilityLabel="Add workspace" onPress={addWorkspace} />
        <Button icon={icon.scratch} label="Start without a workspace" onPress={() => void startScratch()} />
      </WelcomePane>
    </If>
  );
}

/** The dock on screen: the session shown or the draft, with its workspace. */
type Place = { host: Host; workspace: string; session?: string; draft?: string; target?: Target };

function place(): Place | undefined {
  const open = shown();
  if (open) {
    const workspace = sessionOf(open.host, open.id)?.workspace;
    return workspace === undefined ? undefined : { host: open.host, workspace, session: open.id };
  }
  const target = draftTarget();
  return target && { host: target.host, workspace: target.path, draft: draftId(), target };
}

/** The dock of the conversation shown, which stays as another is shown: each has its panels (`panels/slot.ts`), and a
 * page of one parks while another shows. */
function WorkspaceDock(props: { first: Place }) {
  prefetchNeighbours();
  let last = props.first;
  const here = computed(() => (last = place() ?? last));
  // `here` is a new place whenever any session changes (its mode, model, state); the machine, the workspace, the session
  // and the draft's target change only when another is shown, so the conversation and the draft are built again only then.
  const host = computed(() => here().host);
  const workspace = computed(() => here().workspace);
  const session = computed(() => here().session);
  const draft = computed(() => here().draft);
  const target = computed(() => here().target);
  const title = () => session() ? (sessionOf(host(), session() ?? "")?.title ?? "Session") : "New session";
  return (
    <PanelDock
      host={host()}
      workspace={workspace()}
      session={session()}
      draft={draft()}
      title={title()}
      header={() => <SessionHeader host={host()} id={session()} />}
      // A tab's press selects it, so its details are a pointer's hover card; the header's `Reveal` serves every input.
      sessionPreview={(trigger) => <If when={session()} else={trigger}>
        {(id) => <SessionHover host={host()} id={id()} title={title()} trigger={trigger} />}
      </If>}
      actions={() => <If when={session()}>{(id) => <SessionActions host={host()} id={id()} />}</If>}
      // The sidebar docked, the row starts with the header: no empty controls before it.
      leading={sidebarDocked() ? undefined : () => <Leading />}
      conversation={() => (
        <View class="flex-1 bg-background" style={{ backgroundImage: conversationBackground() }}>
          {/* One conversation for every session: its id is data, so a switch swaps the transcript and keeps the shell. */}
          <If when={session()}>{(id) => <Conversation host={host()} id={id()} />}</If>
          <If when={session() ? undefined : target()}>{(draft) => <Draft target={draft()} />}</If>
        </View>
      )}
    />
  );
}

export function Workspace() {
  const placed = computed(() => place() !== undefined);
  return (
    <View class="flex-1">
      <If when={placed()} else={<Welcome />}>
        <View class="flex-1">
          {untracked(() => {
            const first = place();
            return first ? <WorkspaceDock first={first} /> : null;
          })}
          <View ref={shareAnchor("workspace")} accessibilityElementsHidden class="pointer-events-none absolute right-2 top-2 h-(--control-sm) w-(--control-sm)" />
        </View>
      </If>
    </View>
  );
}
