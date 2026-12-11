// A new conversation's draft in the sidebar: a line under its workspace like a session's, with the pen that marks a
// draft on a session's line too (`DraftMark`), the word "Draft", the prompt's first line and its age.
//
// Choosing it opens the composer with the text back. Discarding is by input: a pointer has the chip that appears on hover
// (and under the keyboard's focus) and the right click's menu, a finger the long press's sheet (the sidebar has no
// swipes: a sideways swipe in the phone's drawer is the drawer's own). The prompt is thrown away at once unless it is
// long or has files, then it asks first.
import { Text, View } from "nsh";
import { previewOf, type NewDraft } from "../composer/drafts";
import { hovering } from "../lib/input";
import { ago, fullTime } from "../ui/time";
import { Actions } from "../ui/actions";
import { IconButton, Tip } from "../ui/button";
import { Icon } from "../ui/glyph";
import { groupsOf } from "../ui/menu";
import { Row } from "../ui/row";
import { iconSize } from "../ui/scale";
import { reveal } from "../ui/states";
import { type } from "../ui/type";
import { discardAsked, draftActions, runDraftAction } from "./actions";
import { isDraftOpen, openDraft } from "./model";
import * as icon from "../ui/icon";

const groups = groupsOf(draftActions);

/** The pen that says a prompt waits unsent: a session's line shows it while idle, a draft's line leads with it. */
export const DraftMark = () => <Icon icon={icon.edit} size={iconSize.mark} label="Draft" class="text-faint" />;

export function DraftRow(props: { draft: () => NewDraft }) {
  const draft = props.draft;
  const preview = () => previewOf(draft());
  const age = () => ago(draft().updated);
  return (
    <View>
      <Actions title="Draft" groups={groups} onSelect={(id) => void runDraftAction(draft(), id)}>
        <Row
          lead="Draft"
          nav
          label={preview()}
          selected={isDraftOpen(draft().host, draft().id)}
          onPress={() => openDraft(draft())}
          accessibilityLabel={`Draft: ${preview()}${draft().files && draft().text.trim() ? `, ${draft().files} ${draft().files === 1 ? "attachment" : "attachments"}` : ""}`}
          mark={<DraftMark />}
          trailing={
            <If when={age()}>
              {(text) => (
                <View tooltip={<Tip label={fullTime(draft().updated)} />}>
                  <Text class={`${type.meta} text-faint tabular-nums`}>{text()}</Text>
                </View>
              )}
            </If>
          }
          action={
            <If when={hovering()}>
              <IconButton kind="chip" icon={icon.close} label="Discard draft" onPress={() => void discardAsked(draft())} class={isDraftOpen(draft().host, draft().id) ? "" : reveal()} />
            </If>
          }
        />
      </Actions>
    </View>
  );
}
