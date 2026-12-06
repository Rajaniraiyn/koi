// A test-only app: the changes panel of sessions in three made-up workspaces (a
// repository with changes, a folder in none, a clean repository), whose agent is
// the echo harness (bills nothing), the first shown wide on its host and narrow
// on a mirror of it. The host answers `changes` from a fixed patch, and counts
// how often it was asked.
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { echoHarnesses } from "../harness/echo";
import { type Changes, createHost, type Host } from "../host";
import { patchFiles } from "../host/files";
import { connect, loopback, serve } from "../sync";
import { Toasts } from "../ui/toast";
import { ChangesPanel } from "./changes";
import { panelActions, workspaceOf } from "./index";

const patch = `diff --git a/gone.txt b/gone.txt
deleted file mode 100644
--- a/gone.txt
+++ /dev/null
@@ -1 +0,0 @@
-gone
diff --git a/logo.bin b/logo.bin
Binary files a/logo.bin and b/logo.bin differ
diff --git a/old.md b/new.md
similarity index 100%
rename from old.md
rename to new.md
diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 one
-two
+2
 three
+four
diff --git a/fresh.txt b/fresh.txt
new file mode 100644
--- /dev/null
+++ b/fresh.txt
@@ -0,0 +1 @@
+fresh
`;

const asked = signal(0);
const answers: Record<string, Changes> = {
  "/work/koi": { repo: true, patch, files: patchFiles(patch) },
  "/work/plain": { repo: false },
  "/work/clean": { repo: true, patch: "", files: [] },
};
const host = {
  ...createHost("studio", "studio", echoHarnesses),
  async changes(workspace: string) {
    asked.update((count) => count + 1);
    return answers[workspace] ?? { repo: false };
  },
};
const [here, there] = loopback();
serve(host, here, () => "token");
const ids = signal<Record<string, string>>({});
const mirror = signal<Host>();
Promise.all(Object.keys(answers).map((workspace) => host.createSession(workspace))).then(async ([koi, plain, clean]) => {
  ids.set({ koi, plain, clean });
  mirror.set(await connect(there, "token"));
});

const Pane = (props: { id: string; host: Host; session?: string; class: string }) => (
  <View testID={props.id} class={`border border-border ${props.class}`}>
    <If when={props.session}>
      {(session) => (
        <ChangesPanel
          host={props.host}
          workspace={workspaceOf(props.host, session())}
          session={session()}
          panel={{ kind: "changes", path: "src/a.ts" }}
          {...panelActions(props.host, workspaceOf(props.host, session()), "changes")}
        />
      )}
    </If>
  </View>
);

mount(() => (
  <View class="flex-1 bg-background">
    <View class="flex-row items-center gap-2 p-1">
      <Button onPress={() => void host.send(ids().koi, "/fail")} class="px-2"><Text class="text-sm text-foreground">Run a turn</Text></Button>
      <Text class="text-sm text-foreground">{`Asked ${asked()} times`}</Text>
    </View>
    <Pane id="wide" host={host} session={ids().koi} class="flex-1" />
    <View class="flex-1 flex-row">
      <Pane id="plain" host={host} session={ids().plain} class="flex-1" />
      <Pane id="clean" host={host} session={ids().clean} class="flex-1" />
      <If when={mirror()}>{(remote) => <Pane id="phone" host={remote()} session={ids().koi} class="flex-1" />}</If>
    </View>
    <Toasts />
  </View>
));
