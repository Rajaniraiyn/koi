// The Archived view: the sessions archived on each listed machine, most recently archived first, in place of the
// machine list while it is open. A press brings a session back and opens it; its actions also delete it. A machine's
// heading shows only when several machines have archived sessions, as the main list names a machine only among several.
import { computed, List, signal, Text, token, untracked, View } from "nsh";
import { conventions } from "../lib/traits";
import type { Host, SessionInfo } from "../host";
import { ago, fullTime } from "../ui/time";
import { Actions } from "../ui/actions";
import type { MenuAction } from "../ui/menu";
import { groupsOf } from "../ui/menu";
import { headingGround, list, Row } from "../ui/row";
import { Tip } from "../ui/button";
import { HarnessIcon } from "../ui/harness-icon";
import { type } from "../ui/type";
import { nameOf } from "../lib/path";
import { deleteSession, unarchiveSession } from "./actions";
import { machineList } from "../app/machines";
import * as icon from "../ui/icon";

/** Whether the sidebar shows the Archived view instead of the machines. */
export const archivedOpen = signal(false);

/** The machines reached now that have archived sessions, with them. */
export const archivedByHost = computed(() => machineList().flatMap(({ state }) => {
  const sessions = state.host?.archived?.() ?? [];
  return state.host && sessions.length ? [{ host: state.host, sessions }] : [];
}));

const archivedActions = [
  { id: "unarchive", label: "Unarchive", icon: icon.unarchive },
  { id: "delete", label: "Delete session…", icon: icon.remove, destructive: true, separated: true },
] as const satisfies readonly MenuAction[];
const archivedGroups = groupsOf(archivedActions);

type ArchivedSession = { key: string; host: Host; session: SessionInfo };
type ArchivedLine = ArchivedSession | { key: string; host: Host; heading: true };
const isSession = (line: ArchivedLine): line is ArchivedSession => "session" in line;

/** A cell's archived session, read where it is used: the cell is reused for other lines. */
function ArchivedRow(props: { line: () => ArchivedSession }) {
  const host = () => props.line().host;
  const session = () => props.line().session;
  const archivedAt = () => session().archived ?? session().updated;
  return (
    <Actions
      title={session().title}
      groups={archivedGroups}
      onSelect={(id) => void (id === "delete" ? deleteSession(host(), session()) : unarchiveSession(host(), session()))}
    >
      <Row
        label={session().title}
        nav
        mark={<HarnessIcon harness={session().agent} />}
        lead={nameOf(session().workspace)}
        onPress={() => void unarchiveSession(host(), session())}
        accessibilityLabel={`Unarchive ${session().title}`}
        trailing={
          <View tooltip={<Tip label={`Archived ${fullTime(archivedAt())}`} />}>
            <Text class={`${type.meta} text-faint tabular-nums`}>{ago(archivedAt())}</Text>
          </View>
        }
      />
    </Actions>
  );
}

/** The archived sessions as one virtualized list, as the main list is: a machine's heading (among several) sticks
 * over its sessions. */
export function Archived() {
  const lines = computed(() => {
    const several = archivedByHost().length > 1;
    return archivedByHost().flatMap(({ host, sessions }): ArchivedLine[] => [
      ...(several ? [{ key: `machine:${host.id}`, host, heading: true as const }] : []),
      ...sessions.map((session) => ({ key: `archived:${host.id}\n${session.id}`, host, session })),
    ]);
  });
  const sticky = () => lines().flatMap((line, index) => (isSession(line) ? [] : [index]));
  return (
    <List
      testID="archived"
      each={lines()}
      keyExtractor={(line) => line.key}
      stickyHeaderIndices={sticky()}
      estimatedItemSize={token("nav-row") + token("row-gap")}
      keyboardDismissMode={conventions.keyboardDismiss}
      empty={<View class={list.inset}><Text class={`px-2 pt-4 ${type.meta} text-faint`}>No archived sessions</Text></View>}
      contentClass="pt-1 pb-3"
      class="flex-1 bg-transparent"
    >
      {(line) => {
        const heading = computed(() => !isSession(line()));
        // Made again only when the cell turns from a heading to a session or back; a session's view keeps the last
        // session it showed until then.
        const view = () => {
          if (heading()) return <Row kind="section" label={line().host.name} />;
          const first = untracked(line);
          if (!isSession(first)) return null;
          let last = first;
          const session = () => {
            const now = line();
            if (isSession(now)) last = now;
            return last;
          };
          return <ArchivedRow line={session} />;
        };
        return <View class={`${list.inset} pb-(--row-gap) ${heading() ? (headingGround().class ?? "") : ""}`} macos={heading() ? headingGround().macos : undefined} style={heading() ? headingGround().style : undefined}>{view()}</View>;
      }}
    </List>
  );
}
