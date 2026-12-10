// Test app: the sidebar over 500 sessions in 20 workspaces (25 each, ages from a minute to three weeks), as a long-lived
// machine has it, with a probe of the time labels the scheduler holds. `scale.test.tsx` measures it; the recording of
// its scroll lives in ~/Pictures/koi-references/koi/sidebar-list-2026-12-10/.
import { previewHost } from "../preview";
import { mount, signal, Text, View } from "nsh";
import type { Host, SessionInfo } from "../host";
import { Button } from "../ui/button";
import { timeline } from "../ui/time";
import { entryOf } from "./machine";
import { SessionList } from "./rows";
import { showsAll, toggleShowAll } from "./lines";
import { placeKey } from "../app/nav";
import { Sidebar } from "./sidebar";
import { groundClass } from "../lib/traits";

export const workspaceCount = 20;
export const perWorkspace = 25;

const base = previewHost({ name: "studio" });
const paths = Array.from({ length: workspaceCount }, (_, index) => `/src/project-${String(index + 1).padStart(2, "0")}`);
for (const path of paths) await base.addWorkspace(path);
const model = base.sessions()[0] ?? (await base.createSession(paths[0]), base.sessions()[0]);
const now = Date.now();
const minute = 60_000;
/** Newest first across the machine: workspace by workspace, each a little older than the one before. */
const sessions: SessionInfo[] = paths.flatMap((path, group) =>
  Array.from({ length: perWorkspace }, (_, index) => ({
    ...model,
    id: `s-${group}-${index}`,
    workspace: path,
    title: `Session ${index + 1} in project ${group + 1}`,
    updated: now - (group * perWorkspace + index + 1) * 37 * minute,
    waiting: false,
    status: "ready" as const,
  })),
);
const host: Host = { ...base, workspaces: () => paths, sessions: () => sessions };

const looked = signal("");
const look = () => looked.set(`readers ${timeline().readers}`);

mount(() => (
  <View class="flex-1 flex-row bg-background">
    {/* On the window's ground, as the shell docks the sidebar: a stuck heading stands on the same. */}
    <View class={`w-72 ${groundClass}`}>
      <Sidebar>
        <SessionList machines={[entryOf(host)]} />
      </Sidebar>
    </View>
    <View class="flex-1 items-center justify-center gap-2">
      <Text testID="looked" class="text-foreground">{looked()}</Text>
      <Button label="Look" onPress={look} />
      <Button label="Show all" onPress={() => paths.forEach((path) => showsAll(placeKey(host, path)) || toggleShowAll(placeKey(host, path)))} />
    </View>
  </View>
));
