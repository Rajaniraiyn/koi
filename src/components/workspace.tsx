// The desktop's main pane, beside the sidebar: one session at a time, as T3
// Code and noop show threads, under a bar drawn in the window's title bar (the
// session's title, its workspace and machine). With nothing open it is never
// empty: it is the draft of a new session in the workspace worked in last,
// made when its first prompt is sent; with no workspace yet, T3's hero.
import { keymap, resource, signal, Text, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Toolbar, ToolbarSeparator } from "nsh/base";
import { Icon } from "nsh-icon";
import { Ellipsis, Folder, FolderOpen, FolderPlus, Laptop, Link, MessageSquareDashed, MonitorSmartphone, PanelLeftOpen, Server, SquarePen } from "nsh-icon-lucide";
import { type Agent, agentIds, type Host, permissionModesOf, scratchPath } from "../host";
import { attachmentsOf, setAttachments, takeAttachments } from "../attachments";
import { draftOf, setDraft } from "../drafts";
import { hosts, local } from "../machines";
import { island, openSession, pairingDialog, phone, shown, sidebarDocked, toggleSidebar, touch } from "../nav";
import { TitleBar } from "../ui/title-bar";
import { addWorkspace, chooseTarget, draftTarget, folderName, newSession, runSessionAction, sessionActions, startScratch, StateMark, stateOf, type Target } from "../pages/home";
import { Conversation } from "../pages/session";
import { Button } from "../ui/button";
import { IconButton } from "../ui/icon-button";
import { Menu, MenuTrigger } from "../ui/menu";
import { iconSize } from "../ui/scale";
import { Composer } from "./composer";
import { defaultModelOf, modelCatalog } from "./model-picker";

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
          <IconButton icon={PanelLeftOpen} label="Show sidebar" shortcut="mod+b" onPress={toggleSidebar} />
          <IconButton icon={SquarePen} label="New session" shortcut="mod+n" onPress={newSession} />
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
  const state = () => (info() ? stateOf(props.host, info()!) : "idle");
  return (
    <Bar>
      <View class="min-w-0 flex-1 flex-row items-center gap-2.5 pl-1">
        <If when={state() !== "idle" && state() !== "unread"}>
          <StateMark state={state()} />
        </If>
        <Text class="line-clamp-1 min-w-0 shrink text-sm font-semibold text-foreground">{info()?.title ?? "Session"}</Text>
        <If when={info()}>{(session) => <Breadcrumb host={props.host} path={session().workspace} scratch={session().workspace === scratchPath(props.host.home)} />}</If>
      </View>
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
  const sending = signal(false);
  const send = async () => {
    const prompt = text().trim();
    const target = props.target;
    const images = attachmentsOf(host(), draftKey(target));
    if ((!prompt && !images.length) || sending()) return;
    sending.set(true);
    try {
      const id = await (target.scratch ? target.host.createScratchSession() : target.host.createSession(target.path));
      await target.host.setAgent(id, agent());
      const chosen = model();
      if (chosen) await target.host.setModel(id, chosen);
      const permissionMode = chosenMode();
      if (permissionMode) await target.host.setPermissionMode(id, permissionMode);
      setDraft(target.host, draftKey(target), "");
      openSession(target.host, id);
      await target.host.send(id, prompt, takeAttachments(target.host, draftKey(target)));
    } finally {
      sending.set(false);
    }
  };
  return (
    <View class="flex-1">
      <Bar>
        <Text class="pl-1 text-sm font-semibold text-foreground">New session</Text>
      </Bar>
      <View class="flex-1 justify-end px-4 pb-6">
        <View class="w-full max-w-184 items-center gap-2 self-center">
          <Text class="text-center text-2xl font-normal tracking-tight text-foreground">What should we work on?</Text>
          <View class="flex-row items-center gap-0.5">
            <Text class="text-sm text-muted-foreground">in</Text>
            <TargetPicker target={props.target} />
          </View>
        </View>
      </View>
      <View class="w-full max-w-184 self-center px-4">
        <Composer
          draft={text()}
          onDraft={(value) => setDraft(host(), draftKey(props.target), value)}
          onSend={send}
          busy={false}
          disabled={sending()}
          model={{ catalog: catalog(), agent: agent(), model: model(), onChange: (next, id) => picked.update((was) => ({ ...was, agent: next, models: { ...was.models, [next]: id } })) }}
          permission={{ modes: permissionModesOf(agent()), value: chosenMode() ?? "", onChange: (mode) => picked.update((was) => ({ ...was, modes: { ...was.modes, [agent()]: mode } })) }}
          docked={false}
          attachments={{ images: attachmentsOf(host(), draftKey(props.target)), onChange: (images) => setAttachments(host(), draftKey(props.target), images) }}
        />
      </View>
      <View class="flex-1" />
    </View>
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
          <Text class="mt-8 text-center text-xs text-faint">{`${keymap.label("mod+k")} searches sessions and runs commands`}</Text>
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
            {session() ? <Conversation host={session().host} id={session().id} /> : null}
          </View>
        )}
      </If>
    </View>
  );
}
