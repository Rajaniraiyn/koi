// Test-only app: one session on the echo harness, shown by its host and by a mirror, for link tests. The host reads made-up files.
import { previewHost } from "../preview";
import { mount, signal, Text, View } from "nsh";
import { type FileContent, type Host } from "../host";
import { Conversation } from "../conversation/conversation";
import { PanelDock } from "../panels/dock";
import { connect, serve } from "../sync";
import { loopback } from "../sync/loopback";
import { Toasts } from "../ui/toast";

export const files: Record<string, FileContent> = {
  "/work/koi/README.md": { kind: "text", text: "# Koi\n\nA native home for coding agents. See [the principles](docs/principles.md).\n", size: 80 },
  "/work/koi/docs/principles.md": { kind: "text", text: "# Principles\n\n1. Native first\n2. Nothing billed in tests\n3. One host, every device\n", size: 70 },
  "/work/koi/src/app.ts": { kind: "text", text: Array.from({ length: 80 }, (_, line) => `export const line${line + 1} = ${line + 1};`).join("\n"), size: 2400 },
  "/work/koi/logo.png": { kind: "image", mediaType: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", size: 68 },
  "/work/koi/koi.db": { kind: "binary", size: 3_400_000 },
  "/work/koi/dump.log": { kind: "too-large", size: 40_000_000, limit: 1024 * 1024 },
};

const local = previewHost({ name: "studio" });
const host = {
  ...local,
  async readFile(path: string) {
    const found = files[path];
    if (!found) throw new Error(`${path} doesn't exist`);
    return found;
  },
};
const [here, there] = loopback();
serve(host, here, () => "token");
const desk = signal<string>();
const phone = signal<{ mirror: Host; id: string }>();
host.createSession("/work/koi").then(async (id) => {
  desk.set(id);
  phone.set({ mirror: await connect(there, "token"), id });
});
mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View testID="desk" class="flex-1">
      <If when={desk()}>{(id) => <PanelDock host={host} workspace="/work/koi" session={id()} title="Links" header={() => <Text>Links</Text>} conversation={() => <Conversation host={host} id={id()} />} />}</If>
    </View>
    <View testID="phone" class="flex-1">
      <If when={phone()}>
        {(shown) => <PanelDock host={shown().mirror} workspace="/work/koi" session={shown().id} title="Links" header={() => <Text>Links</Text>} conversation={() => <Conversation host={shown().mirror} id={shown().id} />} />}
      </If>
    </View>
    <Toasts />
  </View>
));
