// Test-only app: a workspace's dock over the echo harness, with echoing terminals. Buttons open panels, switch
// session or workspace, and show the dock without a session (the draft); the palette is mounted.
import { previewHost } from "../preview";
import { mount, signal, Text, View } from "nsh";
import { Button, NavPage, NavStack } from "nsh/base";
import { CommandPalette } from "../app/command-palette";
import { Workspace } from "../app/workspace";
import { localSystem } from "../host/system";
import { openSession, pages, type Route } from "../app/nav";
import type { Pty } from "../native/pty";
import { PanelDock } from "./dock";
import { PanelsPage } from "./phone";
import { newPanelId, openPanel, type Panel } from "./index";

/** The shells' listeners, so a button can feed every terminal at once (a build's output). */
const shells = new Set<(data: string) => void>();
let feed: ReturnType<typeof setInterval> | undefined;
/** Starts or stops 400 lines a second into every terminal: 20 lines each 50 ms. */
function stream() {
  if (feed) return void (clearInterval(feed), (feed = undefined));
  let line = 0;
  feed = setInterval(() => {
    const chunk = Array.from({ length: 20 }, () => `line ${line++}\r\n`).join("");
    shells.forEach((listener) => listener(chunk));
  }, 50);
}

async function echoShell(): Promise<Pty> {
  const listeners = new Set<(data: string) => void>();
  shells.add((data) => listeners.forEach((listener) => listener(data)));
  return {
    write: (data) => listeners.forEach((listener) => listener(data)),
    resize() {},
    kill() {},
    onData: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    onExit: () => () => {},
  };
}

/** The chat leases held now: what views take (`useChatLease`) and give back as they go. */
const leases = signal(0);
const tree: Record<string, { name: string; folder: boolean }[]> = {
  "": [
    { name: "src", folder: true },
    { name: "README.md", folder: false },
  ],
  src: [
    { name: "panels", folder: true },
    { name: "main.ts", folder: false },
  ],
  "src/panels": [{ name: "dock.tsx", folder: false }],
};
const base = previewHost({ system: { ...localSystem(), spawnShell: echoShell } });
const host = {
  ...base,
  retainChat(id: string) {
    const release = base.retainChat?.(id);
    leases.update((count) => count + 1);
    return () => {
      leases.update((count) => count - 1);
      release?.();
    };
  },
  async listFiles(_: string, dir: string) {
    return tree[dir] ?? [];
  },
  async readFile() {
    const text = Array.from({ length: 400 }, (_, line) => `line ${line}`).join("\n");
    return { kind: "text" as const, text, size: text.length };
  },
};
let session: string | undefined;
const sessions: Record<string, string> = {};
host.createSession("/work").then((id) => {
  session = sessions.first = id;
  openSession(host, id);
});
const open = (panel: Panel) => session && openPanel(host, session, panel);
async function show(name: string, workspace: string) {
  sessions[name] ??= await host.createSession(workspace);
  session = sessions[name];
  openSession(host, session);
}
const draft = signal(false);

const Opener = (props: { label: string; panel: () => Panel }) => (
  <Button accessibilityLabel={props.label} class="p-2" onPress={() => open(props.panel())}>
    <Text>{props.label}</Text>
  </Button>
);

const Action = (props: { label: string; onPress: () => void }) => (
  <Button accessibilityLabel={props.label} class="p-2" onPress={props.onPress}>
    <Text>{props.label}</Text>
  </Button>
);

/** The conversation's page: the workspace, or the draft's dock. */
const Main = () => (
  <If when={draft()} else={<Workspace />}>
    <PanelDock host={host} workspace="/work" title="New session" header={() => <Text>New session</Text>} conversation={() => <Text>The draft</Text>} />
  </If>
);

/** The app's stack as the shell lays it (`app/shell.tsx`): the workspace in the session's page, the panels' page over it. */
const Page = (props: { route: Route }) => {
  switch (props.route.name) {
    case "panels":
      return <PanelsPage />;
    case "session":
      return (
        <NavPage title="Session" headerVisible={false}>
          <Main />
        </NavPage>
      );
    default:
      return <NavPage title="Koi" headerVisible={false} />;
  }
};

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row flex-wrap">
      <Opener label="Open file" panel={() => ({ kind: "file", path: "/work/README.md" })} />
      <Opener label="Open changes" panel={() => ({ kind: "changes" })} />
      <Opener label="Open page" panel={() => ({ kind: "browser", url: "http://localhost:3000/", id: newPanelId() })} />
      <Opener label="Open terminal" panel={() => ({ kind: "terminal", id: newPanelId() })} />
      <Opener label="Open turn" panel={() => ({ kind: "changes", turn: "t1" })} />
      <Opener label="Open plan" panel={() => ({ kind: "plan" })} />
      <Opener label="Open files" panel={() => ({ kind: "files" })} />
    </View>
    <View class="flex-row flex-wrap">
      <Action label="First session" onPress={() => void show("first", "/work")} />
      <Action label="Second session" onPress={() => void show("second", "/work")} />
      <Action label="Other workspace" onPress={() => void show("other", "/other")} />
      <Action label="Draft" onPress={() => draft.set(!draft())} />
      <Action label="Stream output" onPress={stream} />
    </View>
    <Text accessibilityLabel="Leases">{`Leases ${leases()}`}</Text>
    <NavStack state={pages} class="flex-1">
      {(route) => <Page route={route} />}
    </NavStack>
    <CommandPalette />
  </View>
));
