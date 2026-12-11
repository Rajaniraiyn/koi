// A new conversation's draft in the sidebar: a line under its workspace like a session's, with the pen that marks a
// draft on a session's line too (`DraftMark`), the word "Draft", the prompt's first line and its age.
//
// Choosing it opens the composer with the text back. Discarding is by input: a pointer has the chip drawn on hover
// (and under the keyboard's focus) and the right click's menu, a finger the long press's sheet (the sidebar has no
// swipes: a sideways swipe in the phone's drawer is the drawer's own). The prompt is thrown away at once unless it is
// long or has files, then it asks first.
import { Text } from "nsh";
import { previewOf, type NewDraft } from "../composer/drafts";
import { hovering } from "../lib/input";
import { ago, fullTime, showsTimes } from "../ui/time";
import { IconButton } from "../ui/button";
import { Icon } from "../ui/glyph";
import { Row } from "../ui/row";
import { iconSize } from "../ui/scale";
import { reveal } from "../ui/states";
import { type } from "../ui/type";
import { discardAsked } from "./actions";
import { isDraftOpen, openDraft } from "./model";
import * as icon from "../ui/icon";

/** The pen that says a prompt waits unsent: a session's line shows it while idle, a draft's line leads with it. */
export const DraftMark = () => <Icon icon={icon.edit} size={iconSize.mark} label="Draft" class="text-faint" />;

/** `hot`: the line is hovered or focused, when its discard chip and its tooltip are drawn. Its actions (the right click's
 * menu, the long press's sheet) are the list's (`ListActions`). */
export function DraftRow(props: { draft: () => NewDraft; space: () => string; hot: () => boolean; near: () => void; far: () => void }) {
  const draft = props.draft;
  const preview = () => previewOf(draft());
  const open = () => isDraftOpen(draft().host, draft().id);
  return (
    <Row
      lead="Draft"
      nav
      label={preview()}
      selected={open()}
      onPress={() => openDraft(draft())}
      onNear={props.near}
      onFar={props.far}
      space={props.space()}
      tip={props.hot() ? { label: preview(), detail: fullTime(draft().updated) } : undefined}
      accessibilityLabel={`Draft: ${preview()}${draft().files && draft().text.trim() ? `, ${draft().files} ${draft().files === 1 ? "attachment" : "attachments"}` : ""}`}
      mark={<DraftMark />}
      // One binding, so one reader of the clock (`ago`); with times off it is hidden.
      trailing={<Text class={`${showsTimes() ? "" : "hidden"} ${type.meta} text-faint tabular-nums`}>{ago(draft().updated)}</Text>}
      actionOn={hovering() && (props.hot() || open())}
      reserve={hovering()}
      action={<IconButton kind="chip" icon={icon.close} label="Discard draft" onPress={() => void discardAsked(draft())} class={open() ? "" : reveal()} />}
    />
  );
}
