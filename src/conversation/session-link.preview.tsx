// Test-only app: a conversation whose reply holds `koi://session` links (in text, alone on a line, in a Markdown link, to a
// session that is gone, to a machine that is not up), over echo machines; the app's own intents open what they name.
import { previewHost } from "../preview";
import { mount, signal, View } from "nsh";
import { Window } from "nsh/desktop";
import { Workspace } from "../app/workspace";
import { serveIntents, sessionLink } from "../app/intent";
import { openSession } from "../app/nav";
import { useRemoteHosts } from "./remotes";
import { Toasts } from "../ui/toast";

const host = previewHost();
host.addWorkspace("/work");
const far = previewHost({ name: "far" });
// `far` is paired but not up: its sessions are not listed.
far.addWorkspace("/away");
const up = signal(false);
const find = (id: string) => (id === host.id || id === "this" ? host : id === far.id && up() ? far : undefined);
serveIntents(find);
useRemoteHosts(find);

(async () => {
  const beta = await host.createSession("/work");
  await host.send(beta, "Beta job");
  const alpha = await host.createSession("/work");
  const to = (session: string, machine = "this") => sessionLink({ host: machine, session, workspace: "/work" });
  await host.send(
    alpha,
    [
      `Inline ${to(beta)} here.`,
      "",
      to(beta, host.id),
      "",
      `[the markdown one](${to(beta)})`,
      "",
      to("missing"),
      "",
      sessionLink({ host: far.id, session: "elsewhere", workspace: "/away" }),
    ].join("\n"),
  );
  openSession(host, alpha);
})();

mount(() => (
  <Window id="main" title="Koi">
    <View class="flex-1 bg-background">
      <Workspace />
      <Toasts />
    </View>
  </Window>
));
