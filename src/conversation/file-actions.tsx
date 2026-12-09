import { Clipboard } from "nsh";
import { cells } from "../lib/traits";
import { openPanel } from "../panels";
import type { MenuAction } from "../ui/menu";
import type { ToolScope } from "./scope";
import * as icon from "../ui/icon";

/** A file row's menu: open it, view its diff, copy its path (its path in the row opens it too, `row.tsx`'s link). `turn` is looked up lazily so streaming does not redraw the row. */
export function fileActions(scope: ReturnType<typeof ToolScope>, file: { path: string; changed?: boolean } | undefined, turn: () => string | undefined) {
  if (!scope || !file) return undefined;
  const items: MenuAction[] = [
    { id: "open", label: "Open in panel", icon: icon.file },
    ...(file.changed ? [{ id: "diff", label: "View diff", icon: icon.diff }] : []),
    { id: "copy", label: "Copy path", icon: icon.copy, separated: true },
  ];
  const onSelect = (id: string) => {
    if (id === "open") openPanel(scope.host, scope.session, { kind: "file", path: file.path });
    else if (id === "diff") openPanel(scope.host, scope.session, { kind: "changes", path: file.path, turn: turn() });
    else void Clipboard.writeText(file.path);
  };
  return { items, onSelect };
}

/** Whether what a row names (a file, a plan, an agent) opens in a panel when pressed: in a session's conversation (the
 * panels beside it, or a phone's panels page), not in a terminal, whose cells keep the thread whole. */
export const opensPanels = (scope: ReturnType<typeof ToolScope>) => !!scope && !cells;
