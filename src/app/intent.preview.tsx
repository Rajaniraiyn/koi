// Test-only app: two echo machines, one beside its session and one that is not up yet, with stand-ins for what asks the
// app to open a session: `koi://notification?…` is a notification press (`session=<title>` names one of this machine's
// sessions, `far` the other machine's, `gone` one that was deleted, `id=<raw>` anything else), and `koi://connect`
// brings the other machine up.
import { previewHost } from "../preview";
import { mount, signal, UrlScheme, View } from "nsh";
import { Window } from "nsh/desktop";
import { Workspace } from "./workspace";
import { entryOf } from "../sidebar/machine";
import { MachineSection } from "../sidebar/rows";
import { Sidebar } from "../sidebar/sidebar";
import { serveIntents, targetId } from "./intent";
import { openNotified } from "./notify";
import { Toasts } from "../ui/toast";

const host = previewHost();
host.addWorkspace("/work");
const far = previewHost({ name: "far" });
far.addWorkspace("/away");
const up = signal(false);
const farSession = far.createSession("/away").then(async (id) => (await far.send(id, "far chat"), id));

serveIntents((id) => (id === host.id ? host : id === far.id && up() ? far : undefined));

UrlScheme.on("open", async ({ url }) => {
  const link = new URL(url);
  if (link.host === "connect") return up.set(true);
  if (link.host !== "notification") return;
  const { searchParams } = link;
  const title = searchParams.get("session");
  const session = title ? host.sessions().find((each) => each.title === title) : undefined;
  if (session) return openNotified(targetId({ host: host.id, session: session.id, workspace: session.workspace }));
  if (searchParams.has("far")) return openNotified(targetId({ host: far.id, session: await farSession, workspace: "/away" }));
  if (searchParams.has("gone")) return openNotified(targetId({ host: host.id, session: "deleted", workspace: "/work" }));
  openNotified(searchParams.get("id") ?? "");
});

mount(() => (
  <Window id="main" title="Koi">
    <View class="flex-1 flex-row bg-background">
      <View class="w-72">
        <Sidebar>
          <View class="flex-1 px-2"><MachineSection machine={entryOf(host)} /></View>
        </Sidebar>
      </View>
      <View class="flex-1"><Workspace /></View>
      <Toasts />
    </View>
  </Window>
));
