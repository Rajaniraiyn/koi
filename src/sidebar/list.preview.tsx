// Screenshot app: the sidebar over a lived-in list beside an empty main pane. Two machines (this one and a paired
// desk), workspaces of a few and of many sessions (one folds behind "Show more"), sessions waiting, failed and idle,
// and the scratch workspace.
import { mount, Scroll, View } from "nsh";
import { echoHarnesses } from "../harness/echo";
import { createHost, type Host, scratchPath } from "../host";
import { list } from "../ui/row";
import { entryOf } from "./machine";
import { MachineSection } from "./rows";
import { Sidebar } from "./sidebar";

async function seed(host: Host, path: string, titles: string[]) {
  await host.addWorkspace(path);
  // Oldest first, so the list (newest first) reads in the order given.
  for (const title of [...titles].reverse()) await host.send(await host.createSession(path), `/rename ${title}`);
}

const studio = createHost("studio", "studio", echoHarnesses);
// Workspaces list newest first: the last added leads.
await studio.addWorkspace("/src/empty");
await seed(studio, "/src/nsh", ["Release 0.8.2 notes", "GTK menu anchoring"]);
// A prompt the echo agent answers with a tool waiting on an approval.
await studio.send(await studio.createSession("/src/nsh"), "Why does the list recycle rows twice?");
await seed(studio, "/src/koi", [
  "Sidebar rows and grouping",
  "Composer pill at rest",
  "Fix the drawer's blur on Android",
  "Progressive blur behind the composer",
  "Permission picker flashes",
  "Dictation follow-ups",
  "Landscape layout on phones",
  "Terminal docked at the bottom",
]);
// A session without a workspace: the scratch folder is no workspace of the list.
await studio.send(await studio.createSession(scratchPath(studio.home)), "/rename What is a CRDT?");

const desk = createHost("desk", "desk", echoHarnesses);
await seed(desk, "/home/desk/api", ["Rate limiter", "Migrate the cron jobs"]);

mount(() => (
  <View class="flex-1 flex-row bg-background">
    <View class="w-72">
      <Sidebar>
        <Scroll class="flex-1" contentClass={`${list.inset} ${list.sections} pt-1 pb-3`}>
          <MachineSection machine={entryOf(studio)} named />
          <MachineSection machine={entryOf(desk, "koi")} named />
        </Scroll>
      </Sidebar>
    </View>
    <View class="flex-1" />
  </View>
));
