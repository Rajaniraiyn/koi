// The desktop's main pane, beside the sidebar: one session at a time, as T3
// Code and noop show threads. With nothing open it is never empty: it is the
// draft of a new session in the workspace worked in last, made when its first
// prompt is sent; with no workspace yet, T3's hero. A workspace's pane is its
// dock (`panels/dock.tsx`): the conversation (the session shown, or the draft)
// and the workspace's panels beside and under it, each group an island whose
// bar is a part of the window's title bar. Alone in its group the
// conversation's tab is the session's header: its state, title and place.
import { computed, keyboardFrame, keymap, resource, signal, Text, untracked, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Toolbar, ToolbarSeparator } from "nsh/base";
import { Icon } from "nsh-icon";
import { Ellipsis, Folder, FolderOpen, FolderPlus, Laptop, Link, MessageSquareDashed, MonitorSmartphone, PanelLeftOpen, Server, SquarePen } from "nsh-icon-lucide";
import { type Agent, agentIds, type Host, permissionModesOf, scratchPath } from "../host";
import { attachmentsOf, type ImageAttachment, setAttachments } from "../composer/images";
import { draftOf, setDraft } from "../composer/drafts";
import { keepComposerFocus } from "./focus";
import { hosts, local } from "../sync/machines";
import { openSession, openSettings, pairingDialog, shown, sidebarDocked, toggleSidebar } from "./nav";
import { insetPanes, paneClass, paneTop, TitleBar } from "../ui/title-bar";
import { addWorkspace, chooseTarget, draftTarget, folderName, newSession, runSessionAction, sessionActions, startScratch, StateMark, stateOf, type Target } from "../sidebar/sidebar";
import { Conversation } from "../conversation/conversation";
import { PanelDock } from "../panels/dock";
import { Button } from "../ui/button";
import { IconButton } from "../ui/icon-button";
import { Menu, MenuTrigger } from "../ui/menu";
import { iconSize } from "../ui/scale";
import { ImageDrop } from "../composer/attachments";
import { keys } from "./command-palette";
import { Composer, ComposerNotice, connectionNotice, type Notice, suggestionsFor } from "../composer/composer";
import { agentHealth, defaultModelOf, modelCatalog } from "../composer/model-picker";
import { island, phone, terminal, touch } from "../lib/platform";

const targetName = (target: Target) => (target.scratch ? "No workspace" : folderName(target.path));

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

/**
 * The main pane's row of the window's title bar where it has no dock (the welcome): nsh's `TitleBar`, the platform's
 * height, the window's controls' room where it overlaps them. Phones have none: their page's header (`PhoneHome`).
 */
function Bar(props: { children: JSX.Element }) {
  if (phone) return null;
  return (
    <TitleBar inset={island} class="border-b border-line">
      <Leading />
      {props.children}
    </TitleBar>
  );
}

/** Where a session runs: its workspace's folder, then its machine. */
function Breadcrumb(props: { host: Host; path: string; scratch?: boolean }) {
  return (
    <View class="min-w-0 shrink-0 flex-row items-center gap-1.5">
      <Icon icon={props.scratch ? MessageSquareDashed : Folder} size={iconSize.small} class="text-faint" />
      <Text class="line-clamp-1 shrink text-sm text-muted-foreground">{props.scratch ? "No workspace" : folderName(props.path)}</Text>
      <Text class="text-sm text-faint">·</Text>
      <Icon icon={props.host === local ? Laptop : Server} size={iconSize.small} class="text-faint" />
      <Text class="line-clamp-1 shrink-2 text-sm text-faint">{props.host.name}</Text>
    </View>
  );
}

/** The session's header, its conversation's tab alone in its bar: its state, title and place; the draft's New session. */
function SessionHeader(props: { host: Host; id?: string }) {
  const info = () => props.host.sessions().find((session) => session.id === props.id);
  const state = () => {
    const session = info();
    return session ? stateOf(props.host, session) : "idle";
  };
  return (
    <View class="min-w-0 flex-row items-center gap-2.5">
      <If when={state() !== "idle" && state() !== "unread"}>
        <StateMark state={state()} />
      </If>
      <Text class="line-clamp-1 min-w-0 shrink text-sm font-semibold text-foreground">{props.id ? (info()?.title ?? "Session") : "New session"}</Text>
      <If when={info()}>{(session) => <Breadcrumb host={props.host} path={session().workspace} scratch={session().workspace === scratchPath(props.host.home)} />}</If>
    </View>
  );
}

/** The session's actions, in its conversation's bar. */
function SessionActions(props: { host: Host; id: string }) {
  return (
    <Menu
      items={sessionActions}
      onSelect={(id) => {
        const session = props.host.sessions().find((each) => each.id === props.id);
        if (session) void runSessionAction(props.host, session, id);
      }}
      accessibilityLabel="Session actions"
      trigger={<MenuTrigger icon={Ellipsis} accessibilityLabel="Session actions" />}
    />
  );
}

/** Every machine's workspaces, and its no-workspace folder: where a draft can go. */
function targets(): Target[] {
  return hosts().flatMap((host) => [...host.workspaces().map((path) => ({ host, path })), { host, path: scratchPath(host.home), scratch: true }]);
}

/** Chooses the draft's workspace: those of every machine, grouped by machine, or a new one. */
function TargetPicker(props: { target: Target }) {
  const list = () => targets();
  const many = () => hosts().length > 1;
  const items = () => [
    ...list().map((target, index) => ({
      id: String(index),
      label: many() ? `${targetName(target)} · ${target.host.name}` : targetName(target),
      icon: target.scratch ? MessageSquareDashed : Folder,
      checked: target.host === props.target.host && target.path === props.target.path,
    })),
    { id: "add", label: "Add workspace…", icon: FolderPlus, separated: true },
  ];
  return (
    <Menu
      items={items()}
      onSelect={(id) => (id === "add" ? addWorkspace() : chooseTarget(list()[Number(id)]))}
      // Add workspace… leaves the focus to the folder picker it opens.
      refocus={(id) => id !== "add"}
      accessibilityLabel="Workspace"
      trigger={
        <MenuTrigger icon={props.target.scratch ? MessageSquareDashed : Folder} label={targetName(props.target)} accessibilityLabel="Workspace" chevron>
          <If when={many()}>
            <Text class="line-clamp-1 shrink text-sm text-faint">{props.target.host.name}</Text>
          </If>
        </MenuTrigger>
      }
    />
  );
}

/** In a terminal the draft's hero sits low, under a taller space than the one below it: a prompt line near the bottom, as a shell's. */

/** The draft's key in the drafts, per workspace: what was typed stays when you look elsewhere. */
const draftKey = (target: Target) => `new\n${target.path}`;

/**
 * A new session not made yet: T3 Code's draft thread, the conversation's place in its workspace's dock until then. The
 * first prompt makes it, in the chosen workspace, and opens it.
 */
function Draft(props: { target: Target }) {
  const host = () => props.target.host;
  const text = () => draftOf(host(), draftKey(props.target));
  /** What the workspace's sessions last used: the agent, and each agent's model and mode. */
  const defaults = resource(() => ({ host: host(), path: props.target.path }), ({ host, path }) => host.workspaceDefaults(path));
  const catalog = modelCatalog(host);
  /** What the user picked here, over the workspace's defaults. */
  const picked = signal<{ agent?: Agent; models: Partial<Record<Agent, string>>; modes: Partial<Record<Agent, string>> }>({ models: {}, modes: {} });
  const agent = (): Agent => picked().agent ?? defaults()?.agent ?? agentIds[0];
  /** The model: picked, else the workspace's last, else the agent's default. */
  const model = () => picked().models[agent()] ?? defaults()?.agents[agent()].model ?? defaultModelOf(catalog()?.[agent()]);
  const chosenMode = () => picked().modes[agent()] ?? defaults()?.agents[agent()].permissionMode;
  const health = agentHealth(host, catalog);
  // The first prompt makes the session and starts it; only once the host took it does the draft clear and the session
  // open. While the machine reconnects it waits; when it fails the text and images stay, and why shows over the composer.
  const sending = signal(false);
  const sendError = signal<string>();
  const send = async () => {
    const prompt = text().trim();
    const target = props.target;
    const images = attachmentsOf(host(), draftKey(target));
    if ((!prompt && !images.length) || sending()) return;
    sending.set(true);
    sendError.set(undefined);
    let id: string | undefined;
    try {
      id = await (target.scratch ? target.host.createScratchSession() : target.host.createSession(target.path));
      await target.host.setAgent(id, agent());
      const chosen = model();
      if (chosen) await target.host.setModel(id, chosen);
      const permissionMode = chosenMode();
      if (permissionMode) await target.host.setPermissionMode(id, permissionMode);
      await target.host.send(id, prompt, images.length ? images : undefined);
      if (text().trim() === prompt) setDraft(target.host, draftKey(target), "");
      setAttachments(target.host, draftKey(target), attachmentsOf(target.host, draftKey(target)).filter((image) => !images.includes(image)));
      // Typing on: the session's composer has the focus if the draft's had it (on a phone, the keyboard stays up).
      keepComposerFocus();
      openSession(target.host, id);
    } catch (error) {
      sendError.set(error instanceof Error ? error.message : String(error));
      // The session never started: it goes, so a retry makes a fresh one.
      if (id) target.host.removeSession(id).catch(() => {});
    } finally {
      sending.set(false);
    }
  };
  const offline = () => host().connection?.() === "offline";
  /** Over the composer: the machine offline or reconnecting, a send that failed, or the chosen agent cannot run there. */
  const notice = (): Notice | undefined => {
    const connection = connectionNotice(host());
    if (connection && (offline() || !sendError())) return connection;
    const failed = sendError();
    if (failed) return { text: failed, tone: "error" };
    const issue = health.issues()[agent()];
    return issue ? { text: issue, tone: "error", actions: [{ label: "Check again", onPress: health.check }, { label: "Open Settings", onPress: () => openSettings(agent()) }] } : undefined;
  };
  const images = () => attachmentsOf(host(), draftKey(props.target));
  const setImages = (next: ImageAttachment[]) => setAttachments(host(), draftKey(props.target), next);
  return (
    // With the keyboard up (phones), the composer stays above it.
    <ImageDrop count={images().length} onAttach={(added) => setImages([...images(), ...added])} class="flex-1" style={{ paddingBottom: keyboardFrame().height }}>
      <View class={`justify-end px-4 pb-6 ${terminal ? "grow-2" : "flex-1"}`}>
        <View class="w-full max-w-(--content-width) items-center gap-2 self-center">
          <Text class="text-center text-2xl font-normal tracking-tight text-foreground">What should we work on?</Text>
          <View class="flex-row items-center gap-0.5">
            <Text class="text-sm text-muted-foreground">in</Text>
            <TargetPicker target={props.target} />
          </View>
        </View>
      </View>
      <View class="w-full max-w-(--content-width) gap-2 self-center px-4">
        <If when={notice()}>{(shown) => <ComposerNotice notice={shown()} />}</If>
        <Composer
          draft={text()}
          onDraft={(value) => setDraft(host(), draftKey(props.target), value)}
          onSend={() => void send()}
          busy={false}
          disabled={sending() || offline()}
          suggestions={suggestionsFor(host(), agent(), props.target.path)}
          model={{
            catalog: catalog(),
            agent: agent(),
            model: model(),
            onChange: (next, id) => picked.update((was) => ({ ...was, agent: next, models: { ...was.models, [next]: id } })),
            agentIssues: health.picker(),
          }}
          permission={{ modes: permissionModesOf(agent()), value: chosenMode() ?? "", onChange: (mode) => picked.update((was) => ({ ...was, modes: { ...was.modes, [agent()]: mode } })) }}
          docked={false}
          attachments={{ images: images(), onChange: setImages }}
        />
      </View>
      <View class="flex-1" />
    </ImageDrop>
  );
}

/** An empty state's message: a mark, what is missing, what it is for, and what to do. */
function Empty(props: { icon: string; title: string; detail: string; children: JSX.Element }) {
  return (
    <View class="flex-1">
      <Bar>
        <View class="flex-1" />
      </Bar>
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
        <Empty icon={MonitorSmartphone} title="Connect to a machine" detail="Claude Code and Codex run on a desktop with Koi. Connect this device to one to drive its agents.">
          <Button variant="primary" icon={Link} label="Connect to a machine…" onPress={() => pairingDialog.set("connect")} />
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
  /** The dock's workspace, by machine and path: another is another dock, its own panels in their places. */
  const where = computed(() => {
    const at = place();
    return at && `${at.host.name}\n${at.workspace}`;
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
