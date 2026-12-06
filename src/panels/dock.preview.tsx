// A test-only app: the main pane (a session's dock) over a host whose agent is
// the echo harness (bills nothing) and whose terminals echo what is typed (no
// shell runs). Buttons open each kind of panel in the session shown, as links,
// the changes' button and the subagents' rows do; the palette is mounted, so
// its commands and the panels' shortcuts work as in the app.
import { mount, Text, View } from "nsh";
import { Button } from "nsh/base";
import { CommandPalette } from "../components/command-palette";
import { Workspace } from "../components/workspace";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { openSession } from "../nav";
import type { Pty } from "../terminal/pty";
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

const host = createHost("preview", echoHarnesses, { spawnShell: echoShell });
let session: string | undefined;
host.createSession("/work").then((id) => {
  session = id;
  openSession(host, id);
});
const open = (panel: Panel) => session && openPanel(host, session, panel);

const Opener = (props: { label: string; panel: () => Panel }) => (
  <Button accessibilityLabel={props.label} class="p-2" onPress={() => open(props.panel())}>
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
    </View>
    <View class="flex-1">
      <Workspace />
    </View>
    <CommandPalette />
  </View>
));
