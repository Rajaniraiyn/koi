// What a row about a file can do, where the row is in a session: open the file,
// view what this reply changed in it, copy its path. The same actions are the
// row's context menu, and buttons in its hover card and under its diff.
import { Clipboard, View } from "nsh";
import { Copy, FileDiff, PanelRight } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { openPanel } from "../panels";
import { Button } from "../ui/button";
import type { MenuAction } from "../ui/menu";
import type { ToolScope } from "./scope";

/**
 * A file row's actions, where the row is in a session: open the file, view what this reply changed in it, copy its path.
 * `turn`, the reply it is in, is looked up when View diff is chosen: read as the row draws, the chat's messages would
 * draw the row again at every streamed word.
 */
export function fileActions(scope: ReturnType<typeof ToolScope>, file: { path: string; changed?: boolean } | undefined, turn: () => string | undefined) {
  if (!scope || !file) return undefined;
  const items: MenuAction[] = [
    { id: "open", label: "Open", icon: PanelRight },
    ...(file.changed ? [{ id: "diff", label: "View diff", icon: FileDiff }] : []),
    { id: "copy", label: "Copy path", icon: Copy, separated: true },
  ];
  const onSelect = (id: string) => {
    if (id === "open") openPanel(scope.host, scope.session, { kind: "file", path: file.path });
    else if (id === "diff") openPanel(scope.host, scope.session, { kind: "changes", path: file.path, turn: turn() });
    else void Clipboard.writeText(file.path);
  };
  return { items, onSelect };
}

/** A file row's buttons, in its card and under its diff: Open, and View diff for a change. */
function FileButtons(props: { actions: NonNullable<ReturnType<typeof fileActions>> }) {
  return (
    <View class="flex-row flex-wrap gap-2">
      <Each of={props.actions.items.filter((item) => item.id !== "copy")} key={(item) => item.id}>
        {(item) => <Button label={item().label} icon={item().icon} onPress={() => props.actions.onSelect(item().id)} class="self-start" />}
      </Each>
    </View>
  );
}

/** `content` with a file's buttons under it, where it has any. */
export const withButtons = (content: JSX.Element | undefined, actions: ReturnType<typeof fileActions>) =>
  content && actions ? (
    <View class="gap-2">
      {content}
      <FileButtons actions={actions} />
    </View>
  ) : (
    content
  );
