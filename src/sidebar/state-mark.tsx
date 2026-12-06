// A session's state as a mark, the same in the sidebar's rows, a folded
// workspace's heading, the session's header and the command palette. Each state
// has a shape of its own, so none is told by its color alone: working a spinner
// (quiet: its motion says it); waiting on an approval an alert circle in the
// warn color; failed a crossed circle in the destructive color; finished unseen
// a dot in the primary color; idle nothing. A terminal draws them as its
// characters (`ui/glyph.tsx`): its 16 colors draw warn and primary the same
// yellow, and the shapes still tell them apart. Under a pointer the mark names
// its state in a tooltip.
import { View } from "nsh";
import { CircleAlert, CircleX } from "nsh-icon-lucide";
import { Tip } from "../ui/button";
import { Dot, Glyph } from "../ui/glyph";
import { Spinner } from "../ui/spinner";
import { iconSize } from "../ui/scale";
import { type SessionState, stateLabels } from "./model";

/** Each state's color (a theme token) and its shape: an icon, or without one a dot. */
const marks: Partial<Record<SessionState, { tone: string; icon?: string }>> = {
  approval: { tone: "warn", icon: CircleAlert },
  failed: { tone: "destructive", icon: CircleX },
  unread: { tone: "primary" },
};

export function StateMark(props: { state: SessionState }) {
  const label = () => stateLabels[props.state];
  return (
    <If when={props.state !== "working"} else={<Spinner size={iconSize.small} class="text-muted-foreground" label={label()} />}>
      <If when={marks[props.state]}>
        {(mark) => (
          <View tooltip={<Tip label={label()} />}>
            <If when={mark().icon} else={<Dot tone={mark().tone} label={label()} />}>
              {(icon) => <Glyph icon={icon()} size={iconSize.small} label={label()} class={`text-${mark().tone}`} />}
            </If>
          </View>
        )}
      </If>
    </If>
  );
}
