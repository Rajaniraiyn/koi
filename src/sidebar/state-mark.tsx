// A session's state as a mark, the same in the sidebar's rows, a folded
// workspace's heading, the session's header and the command palette: working
// a spinner (quiet: its motion says it); waiting on an approval a dot in the
// warn color; failed one in the destructive color; finished unseen one in the
// primary color; idle nothing. A terminal's 16 colors draw warn and primary
// the same yellow, so there the shape tells them apart.
import { Text, View } from "nsh";
import { Spinner } from "../ui/spinner";
import { iconSize } from "../ui/scale";
import { terminal } from "../lib/platform";
import { type SessionState, stateLabels } from "./model";

const dots: Record<SessionState, string> = { approval: "bg-warn", failed: "bg-destructive", unread: "bg-primary", working: "", idle: "" };
const texts: Record<SessionState, string> = { approval: "text-warn", failed: "text-destructive", unread: "text-primary", working: "", idle: "" };
const glyphs: Record<SessionState, string> = { approval: "!", failed: "✕", unread: "●", working: "", idle: "" };

export function StateMark(props: { state: SessionState }) {
  return (
    <If
      when={props.state === "working"}
      else={
        <If when={props.state !== "idle"}>
          <If when={terminal} else={<View accessibilityLabel={stateLabels[props.state]} class={`size-2 rounded-full ${dots[props.state]}`} />}>
            <Text accessibilityLabel={stateLabels[props.state]} class={`font-bold ${texts[props.state]}`}>{glyphs[props.state]}</Text>
          </If>
        </If>
      }
    >
      <Spinner size={iconSize.small} class="text-muted-foreground" label={stateLabels.working} />
    </If>
  );
}
