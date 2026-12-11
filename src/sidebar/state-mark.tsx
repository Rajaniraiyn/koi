import { View } from "nsh";
import { Tip } from "../ui/button";
import { Dot, Glyph } from "../ui/glyph";
import { Spinner } from "../ui/spinner";
import { iconSize } from "../ui/scale";
import { type SessionState, stateLabels } from "./model";
import * as icon from "../ui/icon";

/** Each state's theme color and shape: an icon, else a dot. Shapes differ so color is never the only cue. */
const marks: Partial<Record<SessionState, { tone: string; icon?: string }>> = {
  approval: { tone: "warn", icon: icon.alert },
  failed: { tone: "destructive", icon: icon.failed },
  background: { tone: "muted-foreground", icon: icon.agent },
  unread: { tone: "primary" },
};

/** The mark drawn as itself, with no view around it. */
function Drawn(props: { state: SessionState }) {
  const label = () => stateLabels[props.state];
  return (
    <If when={marks[props.state]}>
      {(mark) => (
        <If when={mark().icon} else={<Dot tone={mark().tone} label={label()} />}>
          {(icon) => <Glyph icon={icon()} label={label()} class={`text-${mark().tone}`} />}
        </If>
      )}
    </If>
  );
}

/**
 * `hint` is the hover's name for the mark; where the mark already opens the session's details (the header) or the line
 * says it in its own tooltip (a sidebar row's), none: without one the mark is a bare icon, with no view and no tooltip
 * around it.
 */
export function StateMark(props: { state: SessionState; hint?: boolean }) {
  return (
    <If when={props.state !== "working"} else={<Spinner size={iconSize.inline} class="text-muted-foreground" label={stateLabels[props.state]} />}>
      <If when={props.hint === false} else={<View tooltip={<Tip label={stateLabels[props.state]} />}><Drawn state={props.state} /></View>}>
        <Drawn state={props.state} />
      </If>
    </If>
  );
}
