// The Archived view: the sessions archived on each listed machine, most recently archived first, in place of the
// machine list while it is open. A press brings a session back and opens it; its actions also delete it. A machine's
// heading shows only when several machines have archived sessions, as the main list names a machine only among several.
import { computed, signal, Text, View } from "nsh";
import type { Host, SessionInfo } from "../host";
import { ago, fullTime } from "../ui/time";
import { Actions } from "../ui/actions";
import type { MenuAction } from "../ui/menu";
import { groupsOf } from "../ui/menu";
import { list, Row } from "../ui/row";
import { Tip } from "../ui/button";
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

function ArchivedRow(props: { host: Host; session: SessionInfo }) {
  const archivedAt = () => props.session.archived ?? props.session.updated;
  return (
    <Actions
      title={props.session.title}
      groups={archivedGroups}
      onSelect={(id) => void (id === "delete" ? deleteSession(props.host, props.session) : unarchiveSession(props.host, props.session))}
    >
      <Row
        label={props.session.title}
        lead={nameOf(props.session.workspace)}
        onPress={() => void unarchiveSession(props.host, props.session)}
        accessibilityLabel={`Unarchive ${props.session.title}`}
        trailing={
          <View tooltip={<Tip label={`Archived ${fullTime(archivedAt())}`} />}>
            <Text class={`${type.meta} text-faint tabular-nums`}>{ago(archivedAt())}</Text>
          </View>
        }
      />
    </Actions>
  );
}

export function Archived() {
  const several = () => archivedByHost().length > 1;
  return (
    <View class={`${list.inset} ${list.sections} pt-1 pb-3`}>
      <Each of={archivedByHost()} key={(entry) => entry.host.id}>
        {(entry) => (
          <View>
            <If when={several()}>
              <Row kind="section" label={entry().host.name} />
            </If>
            <Each of={entry().sessions} key={(session) => session.id}>
              {(session) => <ArchivedRow host={entry().host} session={session()} />}
            </Each>
          </View>
        )}
      </Each>
      <If when={!archivedByHost().length}>
        <Text class={`px-2 pt-4 ${type.meta} text-faint`}>No archived sessions</Text>
      </If>
    </View>
  );
}
