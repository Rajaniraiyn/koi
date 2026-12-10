// A `koi://session` link in a reply, drawn as what it names (the session's title and state), in two forms, both of which
// open the session in the app through `onLink` (`app/links.ts`, never the OS):
// - Chip: in running text, the harness mark, the title (one line, at most `max-w-64`) and the status mark.
// - Card: a link alone on its line (`withCards`): title and status, harness, model and place, the last line of what it
//   says (two lines), and an Open action. Its height is fixed, so a session that is still being found, gone or on a machine
//   that is away takes the same room as one that is known and the transcript never moves.
// The session's state is read as every agent surface reads it: a delegated run of this conversation by its run node
// (`agentTree`, so its status, time and result are the card's in the agents row), any other session by what its machine
// lists. Nothing hovers: both forms are buttons, and the full URL is kept by a long press or right click (chip) and by
// the card's Copy button, on every input.
// Axes: input decides sizes (`row` after a touch, `slopFor`), hover fills (`states.hover`); state decides the words
// (found, still on its way, gone, machine away); space needs nothing: both forms cap their own width and clamp their text.
import { Clipboard, computed, Text, View } from "nsh";
import { Button as Pressable } from "nsh/base";
import { Icon } from "../ui/glyph";
import type { Host, SessionInfo } from "../host";
import { busy } from "../host";
import { type SessionTarget, targetFrom, targetOfLink } from "../lib/session-link";
import { nameOf } from "../lib/path";
import { iconSize, row, slopFor } from "../ui/scale";
import { notify } from "../ui/toast";
import { harnessIcon } from "../ui/harness-icon";
import { feedback } from "../ui/feedback";
import { focusRing, hover, press } from "../ui/states";
import { type } from "../ui/type";
import { type AgentNode, type AgentStatus, statusTable, type Tone } from "./agents";
import { AgentMark } from "./agents-row";
import { remoteHost } from "./remotes";
import { sessionAgents, ticking, tookOf } from "./runs";
import { ToolScope } from "./scope";
import * as icon from "../ui/icon";

const toneClass: Record<Tone, string> = { muted: "text-muted-foreground", warn: "text-warn", danger: "text-destructive", up: "text-up" };

/** What a link shows: found in this conversation's runs, listed by its machine, or why not. */
type Look = {
  title: string;
  status?: AgentStatus;
  harness?: string;
  model?: string;
  place?: string;
  detail: string;
  /** A run node's own time (`tookOf`). */
  node?: AgentNode;
};

function sessionStatus(info: SessionInfo): AgentStatus {
  if (info.waiting) return "blocked";
  if (busy(info.status)) return "running";
  return info.status === "error" ? "failed" : "done";
}

/** The link's session as this device knows it. */
function useLook(url: () => string) {
  const scope = ToolScope();
  const target = computed<SessionTarget | undefined>(() => {
    const named = targetOfLink(url());
    return named && targetFrom(named, scope?.host);
  });
  const host = computed<Host | undefined>(() => {
    const named = target();
    if (!named) return undefined;
    return remoteHost(named.host) ?? (scope?.host.id === named.host ? scope.host : undefined);
  });
  const nodes = computed(() => (scope ? sessionAgents(scope) : []));
  const look = computed<Look>(() => {
    const named = target();
    if (!named) return { title: "Koi session", detail: "This link names no session" };
    const owner = host();
    const node = nodes().find((each) => each.run.info?.remote?.sessionId === named.session);
    const info = owner?.sessions().find((each) => each.id === named.session);
    /** Where the session is: its machine (a run's own, when it names one), then its workspace. */
    const placeOn = (machine: string) => [machine, named.workspace && nameOf(named.workspace)].filter(Boolean).join(" · ");
    const place = placeOn(owner?.name ?? named.host);
    if (node) {
      return { title: node.title, status: node.status, harness: node.harness, model: node.model, place: node.machine ? placeOn(node.machine.name) : place, detail: node.detail ?? "", node };
    }
    if (info) return { title: info.title || "Session", status: sessionStatus(info), harness: info.agent, model: info.model, place, detail: "" };
    if (!owner || owner.connection?.() === "offline") return { title: `Session on ${owner ? owner.name : named.host}`, place, detail: `${owner ? owner.name : "That machine"} isn't connected` };
    const listed = owner.sessions().length > 0;
    return listed ? { title: "Session not found", place, detail: `It is no longer on ${owner.name}` } : { title: "Finding the session", place, detail: `Waiting for ${owner.name}` };
  });
  return { target, look };
}

/** Copies the whole link, for a long press or a right click. */
const copyLink = (url: string) => {
  feedback.longPressed();
  void Clipboard.writeText(url).then(() => notify("Link copied"));
};

/** The harness's mark, or a generic one for what Koi has no mark for. */
const Mark = (props: { harness?: string; class?: string }) => (
  <Icon icon={props.harness ? harnessIcon(props.harness) : icon.chat} size={iconSize.inline} class={props.class ?? "text-muted-foreground"} />
);

/** A link in running text: the harness mark, the title and the status. */
/** What a status says and how it looks; none while the session's status is unknown. */
const facts = (look: { status?: AgentStatus }) => (look.status ? statusTable[look.status] : undefined);

export function SessionChip(props: { url: string; onLink?: (url: string) => void }) {
  const { look } = useLook(() => props.url);
  const spoken = () => [look().title, facts(look())?.spoken, look().place].filter(Boolean).join(", ");
  return (
    <View
      // A selection that holds the chip copies its link.
      copyText={props.url}
      role="button"
      focusable
      accessibilityLabel={`Open session ${look().title}`}
      accessibilityDescription={spoken()}
      onPress={() => props.onLink?.(props.url)}
      onLongPress={() => copyLink(props.url)}
      onContextMenu={() => copyLink(props.url)}
      hitSlop={slopFor("control-sm") || undefined}
      class={`max-w-64 flex-row items-center gap-1.5 self-start rounded-full border-(length:--hairline) border-border bg-muted px-2 ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
    >
      <Mark harness={look().harness} />
      <Text class={`line-clamp-1 min-w-0 shrink ${type.meta} text-foreground`}>{look().title}</Text>
      <If when={look().status}>{(status) => <AgentMark status={status()} />}</If>
    </View>
  );
}

/** A link alone on its line: the session as a card of one fixed height. */
export function SessionCard(props: { url: string; onLink?: (url: string) => void }) {
  const { look } = useLook(() => props.url);
  const going = () => !!facts(look())?.active;
  const now = ticking(going);
  const took = () => {
    const node = look().node;
    return node ? tookOf(node, now()) : undefined;
  };

  const meta = `${type.meta} tabular-nums text-muted-foreground`;
  return (
    <View copyText={props.url} class="h-28 max-w-xl flex-row items-stretch overflow-hidden rounded-(--radius-pane) border-(length:--hairline) border-border bg-card">
      <Pressable
        accessibilityLabel={`Session ${look().title}`}
        accessibilityDescription={[facts(look())?.spoken, look().place, look().detail].filter(Boolean).join(", ")}
        onPress={() => props.onLink?.(props.url)}
        class={`min-w-0 flex-1 justify-between gap-1 px-3 py-2 ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
      >
        <View class="flex-row items-center gap-2">
          <If when={look().status} else={<Mark harness={look().harness} />}>{(status) => <AgentMark status={status()} />}</If>
          <Text class={`line-clamp-1 min-w-0 flex-1 ${type.label} font-medium text-foreground`}>{look().title}</Text>
          <If when={facts(look())}>{(fact) => <Text class={`shrink-0 ${type.meta} ${toneClass[fact().text]}`}>{fact().label}</Text>}</If>
          <If when={took()}>{(time) => <Text class={`shrink-0 ${meta}`}>{time()}</Text>}</If>
        </View>
        <View class="flex-row items-center gap-1.5">
          <Icon icon={look().harness ? harnessIcon(look().harness ?? "") : icon.agent} size={iconSize.mark} class="text-muted-foreground" />
          <Text class={`line-clamp-1 min-w-0 flex-1 ${meta}`}>{[look().model, look().place].filter(Boolean).join(" · ")}</Text>
        </View>
        {/* Two lines are always held, so the card's height never depends on what the session said. */}
        <Text class={`h-9 line-clamp-2 ${type.meta} ${look().status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>{look().detail}</Text>
      </Pressable>
      <View class="shrink-0 justify-between border-l-(length:--hairline) border-border">
        <Pressable
          accessibilityLabel={`Open session ${look().title}`}
          onPress={() => props.onLink?.(props.url)}
          class={`${row} items-center justify-center px-3 ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
        >
          <Text class={`${type.label} font-medium text-info`}>Open</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="Copy link"
          onPress={() => copyLink(props.url)}
          class={`${row} min-w-(--row) items-center justify-center ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
        >
          <Icon icon={icon.copy} size={iconSize.inline} class="text-muted-foreground" />
        </Pressable>
      </View>
    </View>
  );
}
