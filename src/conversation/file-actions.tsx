import { Clipboard, View } from "nsh";
import { Copy, FileDiff, PanelRight } from "nsh-icon-lucide";
import type { JSX } from "nsh/jsx-runtime";
import { openPanel } from "../panels";
import { Button } from "../ui/button";
import type { MenuAction } from "../ui/menu";
import type { ToolScope } from "./scope";

/** A file row's actions: open, view diff, copy path. `turn` is looked up lazily so streaming does not redraw the row. */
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

function FileButtons(props: { actions: NonNullable<ReturnType<typeof fileActions>> }) {
  return (
    <View class="flex-row flex-wrap gap-2">
      <Each of={props.actions.items.filter((item) => item.id !== "copy")} key={(item) => item.id}>
        {(item) => <Button label={item().label} icon={item().icon} onPress={() => props.actions.onSelect(item().id)} class="self-start" />}
      </Each>
    </View>
  );
}

export const withButtons = (content: JSX.Element | undefined, actions: ReturnType<typeof fileActions>) =>
  content && actions ? (
    <View class="gap-2">
      {content}
      <FileButtons actions={actions} />
    </View>
  ) : (
    content
  );
