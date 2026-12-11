import { selectRun } from "../composer/selection";
// The command palette's state: open or not, its query, and the list it shows (the root, the commands alone, or a choice).
import { signal } from "nsh";
import { agentIds, agents } from "../host";
import { harnessIcon } from "../ui/harness-icon";
import { permissionModesIn } from "../harness/access";
import { queries } from "../host/queries";
import type { SessionState } from "../sidebar/model";
import { shownSession } from "./nav";
import * as icon from "../ui/icon";

/** A row of the palette: a command, a session, a workspace, a choice. */
export type Entry = {
  id: string;
  title: string;
  /** Muted words after the title: a session's workspace and machine, a workspace's path. */
  detail?: string;
  icon: string;
  group: string;
  keywords?: string[];
  shortcut?: string;
  /** A session's age, at the row's end. */
  age?: number;
  /** A session's state, as its mark. */
  state?: SessionState;
  /** It does something risky (a mode that skips every approval): the destructive tone. */
  danger?: boolean;
  /** It leaves the palette open on another list (a model to choose). */
  keepsOpen?: boolean;
  /** One of the app's commands: remembered when used. */
  command?: boolean;
  run: () => void | Promise<void>;
  /** Where the words of a transcript search fall in `detail` (UTF-16 offsets): drawn emphasized. */
  marks?: { start: number; end: number }[];
  /** Called when the highlight rests on the entry: it reads ahead what running it will show (a session's newest page). */
  prefetch?: () => void;
};

/** A list other than the root: the commands alone (no `entries`: the view lists them), or a choice's. */
export type Page = { title: string; placeholder: string; entries?: () => Entry[] };

export const open = signal(false);
export const query = signal("");
export const page = signal<Page>();
export function show(at?: Page) {
  page.set(at);
  query.set("");
  open.set(true);
}
export const close = () => open.set(false);
export const togglePalette = () => (open() ? close() : show());
export const commandsPage: Page = { title: "Commands", placeholder: "Run a command" };
export const showCommands = () => show(commandsPage);

export function chooseHarness() {
  const here = shownSession();
  if (!here) return;
  const { host, session } = here;
  show({
    title: "Harnesses",
    placeholder: "Search harnesses",
    entries: () => agentIds.filter((agent) => agent !== session.agent).map((agent) => ({
      id: `agent-${agent}`,
      title: agents[agent].label,
      icon: harnessIcon(agent),
      group: "Harnesses",
      keywords: [agent],
      run: () => selectRun(host, session.id, agent),
    })),
  });
}

/** Lists the models of the shown session's agent, to choose one. */
export async function chooseModel() {
  const here = shownSession();
  if (!here) return;
  const { host, session } = here;
  const group = agents[session.agent].label;
  const models = signal<Entry[]>([]);
  show({ title: "Model", placeholder: `Model for “${session.title}”`, entries: models });
  const listed = await queries.models.load(host, session.agent).catch(() => []);
  models.set([
    { id: "model\n", title: "Default", detail: group, icon: icon.model, group, run: () => selectRun(host, session.id, session.agent, null) },
    ...listed.map((model) => ({ id: `model\n${model.id}`, title: model.label, detail: model.description, icon: icon.model, group, keywords: [model.id], run: () => selectRun(host, session.id, session.agent, model.id) })),
  ]);
}

/** Lists the permission modes the shown session's agent offers, to choose one. */
export function chooseMode() {
  const here = shownSession();
  if (!here) return;
  const { host, session } = here;
  show({
    title: "Permission mode",
    placeholder: `Permission mode for “${session.title}”`,
    entries: () =>
      permissionModesIn(agents[session.agent].harness, session.nativeOptions).map((mode) => ({
        id: `mode\n${mode.id}`,
        title: mode.label,
        detail: [session.permissionMode === mode.id ? "Current" : undefined, mode.description].filter(Boolean).join(" · "),
        icon: mode.icon ?? (mode.dangerous ? icon.permissionRisky : icon.permissionAuto),
        danger: mode.dangerous,
        group: agents[session.agent].label,
        keywords: [mode.id],
        run: () => host.setPermissionMode(session.id, mode.id),
      })),
  });
}
