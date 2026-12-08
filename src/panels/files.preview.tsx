// Test-only app: the files panel on a host (fixed tree, `secret` fails) and on a narrow mirror of it.
import { previewHost } from "../preview";
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { type FileEntry, type Host } from "../host";
import { connect, serve } from "../sync";
import { loopback } from "../sync/loopback";
import { Toasts } from "../ui/toast";
import { FilesPanel } from "./files";
import { keyOf, panelActions, panelsIn } from "./index";

const workspace = "/work/koi";
const tree: Record<string, FileEntry[]> = {
  "": [
    { name: "secret", folder: true },
    { name: "src", folder: true, status: "M" },
    { name: ".gitignore", folder: false },
    { name: "README.md", folder: false, status: "M" },
  ],
  src: [
    { name: "panels", folder: true, status: "U" },
    { name: "app.tsx", folder: false, status: "M" },
    { name: "main.ts", folder: false },
  ],
  "src/panels": [{ name: "files.tsx", folder: false, status: "U" }],
};
const paths = Object.entries(tree).flatMap(([dir, entries]) => entries.filter((entry) => !entry.folder).map((entry) => (dir ? `${dir}/${entry.name}` : entry.name)));
const listed = signal<string[]>([]);
const host = {
  ...previewHost({ name: "studio" }),
  async listFiles(at: string, dir: string) {
    listed.update((all) => [...all, dir || "/"]);
    if (at !== workspace || dir === "secret") throw new Error("Permission denied");
    return tree[dir] ?? [];
  },
  async findFiles(_: string, query: string) {
    return paths.filter((path) => path.includes(query)).map((path) => ({ path, score: 1 }));
  },
};
const [here, there] = loopback();
serve(host, here, () => "token");
const session = signal<string>();
const mirror = signal<Host>();
host.createSession(workspace).then(async (id) => {
  session.set(id);
  mirror.set(await connect(there, "token"));
});

const opened = () => Object.values(panelsIn({ host, workspace }).panels).map(keyOf).join(", ");

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row items-center gap-2 p-1">
      <Button onPress={() => void host.send(session() ?? "", "/fail")} class="px-2"><Text class="text-sm text-foreground">Run a turn</Text></Button>
      <Text class="text-sm text-foreground">{`Listed: ${listed().join(" ")}`}</Text>
    </View>
    <Text class="p-1 text-sm text-foreground">{`Opened: ${opened()}`}</Text>
    <View class="flex-1 flex-row">
      <View testID="desk" class="flex-1 border-(length:--hairline) border-border">
        <If when={session()}>{(id) => <FilesPanel host={host} workspace={workspace} session={id()} panel={{ kind: "files" }} {...panelActions(() => ({ host, workspace }), "files")} />}</If>
      </View>
      <View testID="phone" class="w-72 border-(length:--hairline) border-border">
        <If when={mirror()}>{(remote) => <FilesPanel host={remote()} workspace={workspace} session={session()} panel={{ kind: "files" }} {...panelActions(() => ({ host: remote(), workspace }), "files")} />}</If>
      </View>
    </View>
    <Toasts />
  </View>
));
