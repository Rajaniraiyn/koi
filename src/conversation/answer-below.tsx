// What a transcript row keeps of a request the dock over the composer answers (`composer/pending.tsx`): the request stays
// in its place as a record, and says where to answer. One source of truth: the dock acts on the same part, so the row
// turns into its answer as it would have if answered here, and a request needs no second form (two forms for one request
// would be two drafts and two owners of Mod+Return and Escape).
import { View } from "nsh";
import { Button } from "../ui/button";
import * as icon from "../ui/icon";
import { focusPending } from "./pending";

/** `what`: the request, in a screen reader's words ("Approval", "Question"). A press brings the dock's front card into focus. */
export function AnswerBelow(props: { what: string }) {
  return (
    <View role="group" accessibilityLabel={`${props.what}, answer below`} class="flex-row">
      <Button label="Answer below" icon={icon.arrowDown} size="chip" variant="ghost" onPress={focusPending} />
    </View>
  );
}
