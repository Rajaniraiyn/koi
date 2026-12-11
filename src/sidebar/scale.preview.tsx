// Test app: the sidebar over 500 sessions in 20 workspaces (25 each, ages from a minute to three weeks), as a long-lived
// machine has it, with a probe of the time labels the scheduler holds. `scale.test.tsx` measures it; the recording of
// its scroll lives in ~/Pictures/koi-references/koi/sidebar-list-2026-12-10/. The counts are the storage keys `sessions` and `workspaces`
// (a test's `storage` option; 500 in 20 without them), so a budget can read the same list at 200 and at 5,000.
import { previewHost } from "../preview";
import { mount, signal, Storage, Text, View } from "nsh";
import type { Host, SessionInfo } from "../host";
import { Button } from "../ui/button";
import { timeline } from "../ui/time";
import { entryOf } from "./machine";
import { SessionList } from "./rows";
import { showsAll, toggleShowAll } from "./lines";
import { placeKey } from "../app/nav";
import { Sidebar } from "./sidebar";
import { groundClass } from "../lib/traits";

const stored = async (key: string, fallback: number) => Number((await Storage.getItem(key).catch(() => null)) ?? fallback);
export const workspaceCount = await stored("workspaces", 20);
const total = await stored("sessions", 500);
export const perWorkspace = Math.ceil(total / workspaceCount);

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
    // The first of the first workspace has a digest, as a store's save writes one: its row's tooltip says what it said.
    digest: group === 0 && index === 0 ? { messages: 6, prompts: 3, lastPrompt: "Rename the parser module", lastReply: "Renamed the parser module and updated its callers.", lastActivity: now, pending: 0 } : undefined,
  })),
);
/** The list as a host holds it: one signal, a change replacing the one session's object in a new array. */
const list = signal<SessionInfo[]>(sessions);
const host: Host = { ...base, workspaces: () => paths, sessions: list };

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
      {/* The first session's title changes, as an agent naming its session does. */}
      <Button label="Rename" onPress={() => list.update((all) => all.map((session, index) => (index === 0 ? { ...session, title: "Renamed session" } : session)))} />
      <Button label="Fail" onPress={() => list.update((all) => all.map((session, index) => (index === 1 ? { ...session, status: "error" as const } : session)))} />
      <Button label="Work" onPress={() => list.update((all) => all.map((session, index) => (index === 2 ? { ...session, status: "streaming" as const } : session)))} />
      <Button label="Show all" onPress={() => paths.forEach((path) => showsAll(placeKey(host, path)) || toggleShowAll(placeKey(host, path)))} />
    </View>
  </View>
));
