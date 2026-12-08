// The main pane: the dock of the workspace open now, whose conversation is the session shown or
// the draft of a new session; the welcome before there is any workspace.
import { computed, keymap, signal, Text, untracked, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { HoverCard, Toolbar, ToolbarSeparator } from "nsh/base";
import { Icon } from "../ui/glyph";
import { ChartNoAxesColumn, Ellipsis, Folder, FolderOpen, FolderPlus, MessageSquareDashed, MonitorSmartphone, PanelLeftOpen, Plus, SquarePen } from "nsh-icon-lucide";
import type { Host } from "../host";
import { hosts } from "./machines";
import { Conversation } from "../conversation/conversation";
import { SessionUsageDialog, UsageCounts } from "../conversation/usage";
import { queries } from "../host/queries";
import { PanelDock } from "../panels/dock";
import { runSessionAction, sessionActions } from "../sidebar/actions";
import { addWorkspace, draftTarget, isScratch, newSession, startScratch, stateOf, type Target, targetName } from "../sidebar/model";
import { kindOf, kinds } from "../sidebar/machine";
import { StateMark } from "../sidebar/state-mark";
import { Button, IconButton } from "../ui/button";
import { Menu, MenuTrigger } from "../ui/menu";
import { iconSize } from "../ui/scale";
import { type } from "../ui/type";
import { gap, inactive, islands, paneClass, TitleBar } from "../ui/title-bar";
import { hardwareKeyboard } from "../lib/input";
import { Empty } from "../ui/empty";
import { stacked } from "../ui/space";
import { Draft } from "./draft";
import { keys } from "../lib/keys";
import { pairingDialog, shown } from "./nav";
import { pressSidebar, sidebarDocked } from "../ui/sidebar-layout";
import { shareAnchor } from "./share";
import { conversationBackground } from "../theme/preferences";

/** The title bar's leading controls while the sidebar is not docked. */
function Leading() {
  return (
    <If when={!sidebarDocked()}>
      <Toolbar accessibilityLabel="Sidebar" class="items-center gap-(--bar-gap)">
        <IconButton kind="bar" icon={PanelLeftOpen} label="Show sidebar" shortcut={keys.sidebar} onPress={pressSidebar} />
        <IconButton kind="bar" icon={SquarePen} label="New session" shortcut={keys.newSession} onPress={newSession} />
        <ToolbarSeparator class="h-(--icon-bar) w-px bg-line" />
      </Toolbar>
    </If>
  );
}

function SessionDetails(props: { target: Target; title: string; id: string }) {
  const usage = queries.usage(() => props.target.host.usage ? [props.target.host, props.id] : undefined);
  const kind = () => kindOf(props.target.host);
  const inputShare = () => {
    const { inputTokens, outputTokens } = usage()?.total ?? {};
    if (inputTokens === undefined || outputTokens === undefined || inputTokens + outputTokens <= 0) return;
    return { percent: Math.round(100 * inputTokens / (inputTokens + outputTokens)) };
  };
  return (
    <View accessibilityLabel="Session details" class="gap-2.5">
      <Text class="text-sm font-semibold text-foreground">{props.title}</Text>
      <View class="flex-row items-start gap-2">
        <Icon icon={props.target.scratch ? MessageSquareDashed : Folder} size={iconSize.inline} class="text-muted-foreground" />
        <Text class="min-w-0 flex-1 text-xs text-muted-foreground">{props.target.scratch ? targetName(props.target) : props.target.path}</Text>
      </View>
      <View class="flex-row items-center gap-2">
        <Icon icon={kinds[kind()].icon} size={iconSize.inline} class="text-muted-foreground" />
        <Text class="min-w-0 flex-1 text-xs text-muted-foreground">{kind() === "this" ? "This machine" : props.target.host.name}</Text>
      </View>
      <If when={usage()?.total.messages ? usage()?.total : undefined}>
        {(counts) => (
          <View class="gap-2 border-t-(length:--hairline) border-line pt-2">
            <If when={inputShare()}>
              {(share) => (
                <View accessibilityLabel={`${share().percent}% input, ${100 - share().percent}% output`} class="h-1.5 overflow-hidden rounded-full bg-primary/25">
                  <View class="h-full bg-primary" style={{ width: `${share().percent}%` }} />
                </View>
              )}
            </If>
            <UsageCounts counts={counts()} />
          </View>
        )}
      </If>
    </View>
  );
}

function SessionPreview(props: { host: Host; id: string; workspace: string; title: string; trigger: JSX.Element }) {
  return (
    <HoverCard class="min-w-0 shrink" align="start" offset={6} popupClass="w-72 max-w-full rounded-(--radius) border-(length:--hairline) border-border bg-popover p-3 shadow-md" trigger={props.trigger}>
      <SessionDetails title={props.title} id={props.id} target={{ host: props.host, path: props.workspace, scratch: isScratch(props.host, props.workspace) }} />
    </HoverCard>
  );
}

/** The conversation's compact header and fallback share anchor. */
function SessionHeader(props: { host: Host; id?: string }) {
  const info = () => props.host.sessions().find((session) => session.id === props.id);
  const state = () => {
    const session = info();
    return session ? stateOf(props.host, session) : "idle";
  };
  const dim = inactive("title");
  const title = () => props.id ? (info()?.title ?? "Session") : "New session";
  const label = () => (
    <View testID="session-title" class="min-w-0 shrink flex-row items-center gap-2">
      <If when={state() !== "idle" && state() !== "unread"}>
        <StateMark state={state()} />
      </If>
      <Text class={`line-clamp-1 min-w-0 shrink text-sm font-semibold text-foreground ${dim()}`}>{title()}</Text>
    </View>
  );
  return (
    <View ref={shareAnchor()} class="min-w-0 shrink flex-row">
      <If when={info()} else={label()}>
        {(session) => <SessionPreview host={props.host} id={session().id} workspace={session().workspace} title={title()} trigger={label()} />}
      </If>
    </View>
  );
}

function SessionActions(props: { host: Host; id: string }) {
  const usage = signal(false);
  const usageAction = { id: "usage", label: "Session usage", icon: ChartNoAxesColumn, symbol: "chart.bar" } as const;
  return (
    <>
      <Menu
        items={props.host.usage ? [usageAction, ...sessionActions] : sessionActions}
        refocus={(chosen) => chosen !== "usage"}
        onSelect={(id, anchor) => {
          if (id === "usage") return void usage.set(true);
          const session = props.host.sessions().find((each) => each.id === props.id);
          if (session) void runSessionAction(props.host, session, id, anchor);
        }}
        accessibilityLabel="Session actions"
        trigger={<MenuTrigger kind="bar" icon={Ellipsis} accessibilityLabel="Session actions" />}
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

/** The welcome's pane: the band's row on the ground, the welcome an island under it. */
function WelcomePane(props: { icon: string; title: string; detail: string; children: JSX.Element }) {
  return (
    <View class={`flex-1 ${islands() ? "" : "bg-background"}`}>
      <Bar />
      <View testID="island" desktop={{ windowDrag: false }} class={`flex-1 ${paneClass()}`} style={{ marginRight: gap(), marginBottom: gap() }}>
        <Empty size="hero" {...props} note={hardwareKeyboard() ? `${keymap.label(keys.palette)} searches sessions and runs commands` : undefined} />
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
        <WelcomePane icon={MonitorSmartphone} title="Add a machine" detail="Claude Code and Codex run on a desktop with Koi. Add one to drive its agents from this device.">
          <Button variant="primary" icon={Plus} label="Add a machine…" onPress={() => pairingDialog.set("connect")} />
        </WelcomePane>
      }
    >
      <WelcomePane icon={FolderOpen} title="What should we work on?" detail="Add a project folder to run Claude Code and Codex in it, or start a session without one.">
        <Button variant="primary" icon={FolderPlus} label="Add workspace…" accessibilityLabel="Add workspace" onPress={addWorkspace} />
        <Button icon={MessageSquareDashed} label="Start without a workspace" onPress={() => void startScratch()} />
      </WelcomePane>
    </If>
  );
}

/** The dock on screen: the session shown or the draft, with its workspace. */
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

function WorkspaceDock(props: { host: Host; workspace: string }) {
  // Keeps this workspace's last place while another workspace's dock replaces it.
  let last = untracked(place);
  const here = computed(() => {
    const at = place();
    if (at?.host === props.host && at.workspace === props.workspace) last = at;
    return last;
  });
  // `here` is a new place whenever any session changes (its mode, model, state); the session and the draft's target
  // change only when another is shown, so the conversation and the draft are built again only then.
  const session = computed(() => here()?.session);
  const target = computed(() => here()?.target);
  const title = () => session() ? (props.host.sessions().find((info) => info.id === session())?.title ?? "Session") : "New session";
  return (
    <PanelDock
      host={props.host}
      workspace={props.workspace}
      session={session()}
      title={title()}
      header={() => <SessionHeader host={props.host} id={session()} />}
      sessionPreview={(trigger) => <If when={session()} else={trigger}>
        {(id) => <SessionPreview host={props.host} id={id()} workspace={props.workspace} title={title()} trigger={trigger} />}
      </If>}
      actions={() => <If when={session()}>{(id) => <SessionActions host={props.host} id={id()} />}</If>}
      // The sidebar docked, the row starts with the header: no empty controls before it.
      leading={sidebarDocked() ? undefined : () => <Leading />}
      conversation={() => (
        <View class="flex-1 bg-background" style={{ backgroundImage: conversationBackground() }}>
          {session() ? <Conversation host={props.host} id={untracked(session) ?? ""} /> : null}
          <If when={session() ? undefined : target()}>{(draft) => <Draft target={draft()} />}</If>
        </View>
      )}
    />
  );
}

export function Workspace() {
  /** The dock's workspace by machine id and path; another workspace is another dock. */
  const where = computed(() => {
    const at = place();
    return at && `${at.host.id}\n${at.workspace}`;
  });
  return (
    <View class="flex-1">
      <If
        when={where()}
        else={
          <Welcome />
        }
      >
        {(key) => (
          <View class="flex-1">
            {key() && untracked(() => {
              const at = place();
              return at ? <WorkspaceDock host={at.host} workspace={at.workspace} /> : null;
            })}
            <View ref={shareAnchor("workspace")} accessibilityElementsHidden class="pointer-events-none absolute right-2 top-2 h-(--control-sm) w-(--control-sm)" />
          </View>
        )}
      </If>
    </View>
  );
}
