import { View } from "nsh";
import { Bot, CircleAlert, CircleX } from "nsh-icon-lucide";
import { Tip } from "../ui/button";
import { Dot, Glyph } from "../ui/glyph";
import { Spinner } from "../ui/spinner";
import { iconSize } from "../ui/scale";
import { type SessionState, stateLabels } from "./model";

/** Each state's theme color and shape: an icon, else a dot. Shapes differ so color is never the only cue. */
const marks: Partial<Record<SessionState, { tone: string; icon?: string }>> = {
  approval: { tone: "warn", icon: CircleAlert },
  failed: { tone: "destructive", icon: CircleX },
  background: { tone: "muted-foreground", icon: Bot },
  unread: { tone: "primary" },
};

export function StateMark(props: { state: SessionState }) {
  const label = () => stateLabels[props.state];
  return (
    <If when={props.state !== "working"} else={<Spinner size={iconSize.inline} class="text-muted-foreground" label={label()} />}>
      <If when={marks[props.state]}>
        {(mark) => (
          <View tooltip={<Tip label={label()} />}>
            <If when={mark().icon} else={<Dot tone={mark().tone} label={label()} />}>
              {(icon) => <Glyph icon={icon()} label={label()} class={`text-${mark().tone}`} />}
            </If>
          </View>
        )}
      </If>
    </If>
  );
}
