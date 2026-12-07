// Test-only app: a terminal panel over a made-up shell that sets a title, echoes input, goes to a folder on `cd <path>`
// and ends on `exit <code>`.
// Lines show what the host's shells were asked; buttons hide, collapse (to no height, still mounted, as a hidden dock
// keeps it) and close the panel.
import { previewHost } from "../preview";
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { localSystem } from "../host/system";
import type { Pty } from "../native/pty";
import { keyOf, openPanelIn, type Panel, panelActions, panelDetail, panelsIn, panelTitle, setPanelsIn } from "./index";
import { TerminalPanel } from "./terminal";

const started = signal<string[]>([]);
const killed = signal(0);
const size = signal("");
const typed = signal("");

async function madeUpShell(cwd: string, cols: number, rows: number): Promise<Pty> {
  started.update((all) => [...all, cwd]);
  size.set(`${cols}x${rows}`);
  const output = new Set<(data: string) => void>();
  const exits = new Set<(code: number | null) => void>();
  let line = "";
  let folder: string | undefined;
  const end = (code: number | null) => exits.forEach((listener) => listener(code));
  setTimeout(() => output.forEach((listener) => listener(`\x1b]0;shell ${started().length}\x07$ `)), 0);
  return {
    write(data) {
      typed.update((all) => all + data);
      for (const key of data) {
        if (key !== "\r") {
          line += key;
          output.forEach((listener) => listener(key));
          continue;
        }
        const exit = /^exit (\d+)$/.exec(line);
        const cd = /^cd (.+)$/.exec(line);
        line = "";
        if (exit) return end(Number(exit[1]));
        if (cd) folder = cd[1];
        output.forEach((listener) => listener("\r\n$ "));
      }
    },
    resize: (cols, rows) => size.set(`${cols}x${rows}`),
    folder: () => folder,
    kill() {
      killed.update((count) => count + 1);
      end(null);
    },
    onData: (listener) => (output.add(listener), () => output.delete(listener)),
    onExit: (listener) => (exits.add(listener), () => exits.delete(listener)),
  };
}

const host = previewHost({ system: { ...localSystem(), spawnShell: madeUpShell } });
const panel: Panel = { kind: "terminal", id: "t1" };
const session = signal<string>();
const hidden = signal(false);
const collapsed = signal(false);
host.createSession("/work").then((id) => {
  openPanelIn(host, "/work", panel);
  session.set(id);
});

const shown = () => {
  const id = session();
  const open = id && panelsIn(host, "/work").panels[keyOf(panel)];
  return id && open && open.kind === "terminal" && !hidden() ? { id, open } : undefined;
};

const title = () => [panelTitle(host, "/work", keyOf(panel)) ?? "none", panelDetail(host, "/work", keyOf(panel))].filter(Boolean).join(" in ");

function close() {
  const { [keyOf(panel)]: _, ...rest } = panelsIn(host, "/work").panels;
  setPanelsIn(host, "/work", { ...panelsIn(host, "/work"), panels: rest });
}

const Action = (props: { label: string; onPress: () => void }) => (
  <Button accessibilityLabel={props.label} class="p-2" onPress={props.onPress}>
    <Text>{props.label}</Text>
  </Button>
);

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row">
      <Action label={hidden() ? "Show panel" : "Hide panel"} onPress={() => hidden.set(!hidden())} />
      <Action label={collapsed() ? "Expand panel" : "Collapse panel"} onPress={() => collapsed.set(!collapsed())} />
      <Action label="Close panel" onPress={close} />
    </View>
    <Text>{`Started in ${started().join(", ")}`}</Text>
    <Text>{`Shells ${started().length}, ended ${killed()}`}</Text>
    <Text>{`Size ${size()}`}</Text>
    <Text>{`Title ${title()}`}</Text>
    <Text>{`Typed [${JSON.stringify(typed())}]`}</Text>
    <View class={collapsed() ? "h-0 w-0 overflow-hidden" : "flex-1"}>
      <If when={shown()}>{(it) => <TerminalPanel host={host} workspace="/work" session={it().id} panel={{ kind: "terminal", id: "t1" }} {...panelActions(host, "/work", keyOf(panel))} />}</If>
    </View>
  </View>
));
