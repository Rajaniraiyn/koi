// A test-only app: the main pane (a workspace's dock) over a host whose agent
// is the echo harness (bills nothing) and whose terminals echo what is typed
// (no shell runs). Buttons open each kind of panel in the session shown, as
// links, the changes' button and the subagents' rows do, show another session
// of the workspace, one of another workspace, or the workspace's dock without a
// session (as the draft has it); the palette is mounted, so its commands and
// the panels' shortcuts work as in the app.
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { CommandPalette } from "../app/command-palette";
import { Workspace } from "../app/workspace";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { localSystem } from "../host/system";
import { openSession } from "../app/nav";
import type { Pty } from "../native/pty";
import { PanelDock } from "./dock";
import { newPanelId, openPanel, type Panel } from "./index";

/** A shell that echoes its input and never exits. */
async function echoShell(): Promise<Pty> {
  const listeners = new Set<(data: string) => void>();
  return {
    write: (data) => listeners.forEach((listener) => listener(data)),
    resize() {},
    kill() {},
    onData: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    onExit: () => () => {},
  };
}

const host = createHost("preview", "preview", echoHarnesses, { ...localSystem(), spawnShell: echoShell });
let session: string | undefined;
const sessions: Record<string, string> = {};
host.createSession("/work").then((id) => {
  session = sessions.first = id;
  openSession(host, id);
});
const open = (panel: Panel) => session && openPanel(host, session, panel);
/** Shows the session called `name`, made in `workspace` the first time. */
async function show(name: string, workspace: string) {
  sessions[name] ??= await host.createSession(workspace);
  session = sessions[name];
  openSession(host, session);
}
/** The workspace's dock without a session, as the draft shows it. */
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

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row">
      <Opener label="Open file" panel={() => ({ kind: "file", path: "/work/README.md" })} />
      <Opener label="Open changes" panel={() => ({ kind: "changes" })} />
      <Opener label="Open page" panel={() => ({ kind: "browser", url: "http://localhost:3000/", id: newPanelId() })} />
      <Opener label="Open terminal" panel={() => ({ kind: "terminal", id: newPanelId() })} />
      <Opener label="Open turn" panel={() => ({ kind: "changes", turn: "t1" })} />
      <Opener label="Open plan" panel={() => ({ kind: "plan" })} />
    </View>
    <View class="flex-row">
      <Action label="First session" onPress={() => void show("first", "/work")} />
      <Action label="Second session" onPress={() => void show("second", "/work")} />
      <Action label="Other workspace" onPress={() => void show("other", "/other")} />
      <Action label="Draft" onPress={() => draft.set(!draft())} />
    </View>
    <View class="flex-1">
      <If when={draft()} else={<Workspace />}>
        <PanelDock host={host} workspace="/work" title="New session" header={() => <Text>New session</Text>} conversation={() => <Text>The draft</Text>} />
      </If>
    </View>
    <CommandPalette />
  </View>
));
