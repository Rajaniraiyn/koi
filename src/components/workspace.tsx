// The desktop's main pane, beside the sidebar: one session at a time, as T3
// Code and noop show threads, under a bar drawn in the window's title bar (the
// session's title, its workspace and machine). With nothing open it is never
// empty: it is the draft of a new session in the workspace worked in last,
// made when its first prompt is sent; with no workspace yet, T3's hero. A
// session's pane is its dock (`panels/dock.tsx`): the conversation, and the
// panels beside and under it, which the bar's toggles show and hide.
import { keyboardFrame, keymap, platform, resource, signal, Text, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Toolbar, ToolbarSeparator } from "nsh/base";
import { Icon } from "nsh-icon";
import { Ellipsis, Folder, FolderOpen, FolderPlus, Laptop, Link, MessageSquareDashed, MonitorSmartphone, PanelBottom, PanelBottomClose, PanelLeftOpen, PanelRight, PanelRightClose, Server, SquarePen } from "nsh-icon-lucide";
import { type Agent, agentIds, type Host, permissionModesOf, scratchPath } from "../host";
import { attachmentsOf, type ImageAttachment, setAttachments } from "../attachments";
import { draftOf, setDraft } from "../drafts";
import { keepComposerFocus } from "../focus";
import { hosts, local } from "../machines";
import { island, openSession, openSettings, pairingDialog, phone, shown, sidebarDocked, toggleSidebar, touch } from "../nav";
import { TitleBar } from "../ui/title-bar";
import { addWorkspace, chooseTarget, draftTarget, folderName, newSession, runSessionAction, sessionActions, startScratch, StateMark, stateOf, type Target } from "../pages/home";
import { Conversation } from "../pages/session";
import { PanelDock } from "../panels/dock";
import { dockShown, toggleDock } from "../panels";
import { Button } from "../ui/button";
import { IconButton } from "../ui/icon-button";
import { Menu, MenuTrigger } from "../ui/menu";
import { iconSize } from "../ui/scale";
import { ImageDrop } from "./attachments";
import { keys } from "./command-palette";
import { Composer, ComposerNotice, connectionNotice, type Notice, suggestionsFor } from "./composer";
import { agentHealth, defaultModelOf, modelCatalog } from "./model-picker";

const targetName = (target: Target) => (target.scratch ? "No workspace" : folderName(target.path));

/**
 * The main pane's row of the window's title bar (nsh's `TitleBar`: the platform's height, the window's controls' room
 * where it overlaps them). With the sidebar hidden or collapsed it starts with the sidebar's toggle and New session.
 * Phones have none: their page's header (`PhoneHome`) holds the same.
 */
export function Bar(props: { children: JSX.Element }) {
  if (phone) return null;
  return (
    <TitleBar inset={island} class="border-b border-line">
      <If when={!sidebarDocked()}>
        <Toolbar accessibilityLabel="Sidebar" class="items-center gap-0.5">
          <IconButton icon={PanelLeftOpen} label="Show sidebar" shortcut={keys.sidebar} onPress={toggleSidebar} />
          <IconButton icon={SquarePen} label="New session" shortcut={keys.newSession} onPress={newSession} />
          <ToolbarSeparator class="mx-1 h-4 w-px bg-line" />
        </Toolbar>
      </If>
      {props.children}
    </TitleBar>
  );
}

/** Where a session runs: its workspace's folder, then its machine. */
function Breadcrumb(props: { host: Host; path: string; scratch?: boolean }) {
  return (
    <View class="min-w-0 max-w-[45%] shrink-0 flex-row items-center gap-1.5">
      <Icon icon={props.scratch ? MessageSquareDashed : Folder} size={iconSize.small} class="text-faint" />
      <Text class="line-clamp-1 shrink text-sm text-muted-foreground">{props.scratch ? "No workspace" : folderName(props.path)}</Text>
      <Text class="text-sm text-faint">·</Text>
      <Icon icon={props.host === local ? Laptop : Server} size={iconSize.small} class="text-faint" />
      <Text class="line-clamp-1 shrink-2 text-sm text-faint">{props.host.name}</Text>
    </View>
  );
}

/** The open session's bar: its state, title and place, and its actions. */
function SessionBar(props: { host: Host; id: string }) {
  const info = () => props.host.sessions().find((session) => session.id === props.id);
  const state = () => {
    const session = info();
    return session ? stateOf(props.host, session) : "idle";
  };
  return (
    <Bar>
      <View class="min-w-0 flex-1 flex-row items-center gap-2.5 pl-1">
        <If when={state() !== "idle" && state() !== "unread"}>
          <StateMark state={state()} />
        </If>
        <Text class="line-clamp-1 min-w-0 shrink text-sm font-semibold text-foreground">{info()?.title ?? "Session"}</Text>
        <If when={info()}>{(session) => <Breadcrumb host={props.host} path={session().workspace} scratch={session().workspace === scratchPath(props.host.home)} />}</If>
      </View>
      {/* The docks' toggles, as T3 Code's header and VS Code's title bar: lit while their dock shows. */}
      <Toolbar accessibilityLabel="Panels" class="items-center gap-0.5">
        <IconButton
          icon={dockShown("bottom") ? PanelBottomClose : PanelBottom}
          label={dockShown("bottom") ? "Hide terminal" : "Show terminal"}
          shortcut={keys.terminal}
          onPress={() => toggleDock("bottom")}
          class={dockShown("bottom") ? "bg-selected" : ""}
        />
        <IconButton
          icon={dockShown("right") ? PanelRightClose : PanelRight}
          label={dockShown("right") ? "Hide panel" : "Show panel"}
          shortcut={keys.panel}
          onPress={() => toggleDock("right")}
          class={dockShown("right") ? "bg-selected" : ""}
        />
      </Toolbar>
      <Menu
        items={sessionActions}
        onSelect={(id) => {
          const session = info();
          if (session) void runSessionAction(props.host, session, id);
        }}
        accessibilityLabel="Session actions"
        trigger={<MenuTrigger icon={Ellipsis} accessibilityLabel="Session actions" />}
      />
    </Bar>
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
const terminal = platform.idiom === "terminal";

/** The draft's key in the drafts, per workspace: what was typed stays when you look elsewhere. */
const draftKey = (target: Target) => `new\n${target.path}`;

/** A new session not made yet: T3 Code's draft thread. The first prompt makes it, in the chosen workspace, and opens it. */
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
      <Bar>
        <Text class="pl-1 text-sm font-semibold text-foreground">New session</Text>
      </Bar>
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

export function Workspace() {
  return (
    <View class="flex-1 bg-background">
      <If
        when={shown()}
        else={
          <If when={draftTarget()} else={<Welcome />}>
            {(target) => (target() ? <Draft target={target()} /> : null)}
          </If>
        }
      >
        {(session) => (
          <View class="flex-1">
            {session() ? <SessionBar host={session().host} id={session().id} /> : null}
            {session() ? <PanelDock host={session().host} session={session().id} conversation={() => <Conversation host={session().host} id={session().id} />} /> : null}
          </View>
        )}
      </If>
    </View>
  );
}
