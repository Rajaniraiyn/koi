// Every kind of panel, registered once: what a panel can show, and the one
// place the dock, the launcher and the workspace's panels learn a panel's
// nature (its key, title, icon, dock, content, lifetime, offer). A new kind
// is a module with a `definePanel` and a line in `registry`.
//
// The launcher is a kind too: what an empty dock or a new tab shows, the
// tiles and rows of every kind (its own aside), whose choice takes its place.
import { LayoutGrid } from "nsh-icon-lucide";
import { browserPanel } from "./browser";
import { changesPanel } from "./changes";
import { filePanel } from "./file";
import { filesPanel } from "./files";
import { definePanel, type PanelKind, type PanelProps, type Where } from "./kind";
import { Launcher, type Offer } from "./launcher";
import { planPanel } from "./plan";
import { subagentPanel } from "./subagent";
import { terminalPanel } from "./terminal";

/** What to open in its place: an empty dock's, a new tab's. */
export type LauncherData = { kind: "launcher"; id: string };

const launcherPanel = definePanel<LauncherData>({
  kind: "launcher",
  name: "New tab",
  icon: LayoutGrid,
  id: (panel) => panel.id,
  Content: (props) => <Launcher host={props.host} workspace={props.workspace} session={props.session} offers={offers()} onOpen={props.replace} />,
});

/**
 * The kinds, by kind, in the launcher's order (its tiles, then its rows). Read when first asked, not as the module
 * loads: a kind's module reaches this one back through the app's modules (links, the conversation's tool rows open
 * panels), and may still be loading then.
 */
const registryOf = () => ({
  changes: changesPanel,
  files: filesPanel,
  terminal: terminalPanel,
  browser: browserPanel,
  plan: planPanel,
  subagent: subagentPanel,
  file: filePanel,
  launcher: launcherPanel,
});
type Registry = ReturnType<typeof registryOf>;
type Kind = keyof Registry;
type DataOf<K extends Kind> = Parameters<Registry[K]["Content"]>[0]["panel"];

/** What a panel shows: one of the registered kinds' panels. */
export type Panel = { [K in Kind]: DataOf<K> }[Kind];

type Kinds = { [K in Kind]: PanelKind<DataOf<K>> };
let registry: Kinds | undefined;
const kinds = (): Kinds => (registry ??= registryOf());

/** A panel's kind. */
export function kindOf<K extends Kind>(panel: DataOf<K> & { kind: K }): PanelKind<DataOf<K>> {
  return kinds()[panel.kind];
}

/** Every kind as the launcher reads it. */
export const offers = (): Offer[] => Object.values(kinds());

/** A panel's key in the layout: unique per thing shown, so opening it again shows the one there. */
export function keyOf(panel: Panel): string {
  const id = kindOf(panel).id?.(panel);
  return id === undefined ? panel.kind : `${panel.kind}:${id}`;
}

/** A panel's own title, from what it shows (a title the panel gives itself goes over it). */
export const titleOf = (panel: Panel) => kindOf(panel).title?.(panel) ?? kindOf(panel).name;
/** A panel's icon. */
export const iconOf = (panel: Panel) => kindOf(panel).icon;
/** What a panel's kind is called. */
export const kindNameOf = (panel: Panel) => kindOf(panel).name;
/** The dock a panel opens into when it is not in the layout: a terminal the bottom one, everything else the right one. */
export const sideOf = (panel: Panel) => kindOf(panel).side ?? "right";
/** A session's own panels: another session shown closes them. */
export const sessionBound = (panel: Panel) => kindOf(panel).sessionBound?.(panel) ?? false;
/** A panel left its workspace for good: what it holds outside its view ends. */
export const closed = (panel: Panel, where: Where) => kindOf(panel).closed?.(panel, where);

/** A panel's content, by its kind. */
export function PanelContent(props: PanelProps<Panel>) {
  // A key is of one kind for good, so its content's component is chosen once.
  const Content = kindOf(props.panel).Content;
  return <Content host={props.host} workspace={props.workspace} session={props.session} panel={props.panel} open={props.open} replace={props.replace} retitle={props.retitle} />;
}
