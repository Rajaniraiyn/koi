import { z } from "zod";
import { browserPanel } from "./browser";
import { changesPanel } from "./changes";
import { delegatedPanel } from "./delegated";
import { filePanel } from "./file";
import { filesPanel } from "./files";
import { definePanel, type PanelKind, type PanelProps, type Where } from "./kind";
import { Contained } from "../ui/error-boundary";
import { Launcher, type Offer } from "./launcher";
import { planPanel } from "./plan";
import { subagentPanel } from "./subagent";
import { terminalPanel } from "./terminal";
import * as icon from "../ui/icon";

type LauncherData = { kind: "launcher"; id: string };

const launcherPanel = definePanel<LauncherData>({
  kind: "launcher",
  name: "New tab",
  icon: icon.panels,
  id: (panel) => panel.id,
  data: z.object({ kind: z.literal("launcher"), id: z.string() }),
  Content: (props) => <Launcher host={props.host} workspace={props.workspace} session={props.session} offers={offers()} onOpen={props.replace} />,
});

/** The kinds in the launcher's order. Read lazily: kind modules import this one back through the app, so they may still be loading. */
const registryOf = () => ({
  changes: changesPanel,
  files: filesPanel,
  terminal: terminalPanel,
  browser: browserPanel,
  plan: planPanel,
  subagent: subagentPanel,
  delegated: delegatedPanel,
  file: filePanel,
  launcher: launcherPanel,
});
type Registry = ReturnType<typeof registryOf>;
type Kind = keyof Registry;
type DataOf<K extends Kind> = Parameters<Registry[K]["Content"]>[0]["panel"];

export type Panel = { [K in Kind]: DataOf<K> }[Kind];

type Kinds = { [K in Kind]: PanelKind<DataOf<K>> };
let registry: Kinds | undefined;
const kinds = (): Kinds => (registry ??= registryOf());

function kindOf<K extends Kind>(panel: DataOf<K> & { kind: K }): PanelKind<DataOf<K>> {
  return kinds()[panel.kind];
}

export const offers = (): Offer[] => Object.values(kinds());

/** A panel's key in the layout: unique per thing shown, so opening it again shows the one there. */
export function keyOf(panel: Panel): string {
  const id = kindOf(panel).id?.(panel);
  return id === undefined ? panel.kind : `${panel.kind}:${id}`;
}

/** A panel's own title, from what it shows (a title the panel gives itself goes over it). */
export const titleOf = (panel: Panel) => kindOf(panel).title?.(panel) ?? kindOf(panel).name;
export const iconOf = (panel: Panel) => kindOf(panel).icon;
/** Whether the panel's view holds its session's chat live while mounted. */
export const followsOf = (panel: Panel) => kindOf(panel).follows?.(panel) ?? false;
export const kindNameOf = (panel: Panel) => kindOf(panel).name;
/** A panel as it is kept and read back: one of the kinds, with what its kind keeps. */
export const panelSchema = z.custom<Panel>((value) => Object.values(kinds()).some((each) => each.data.safeParse(value).success)).transform((panel) => kindOf(panel).data.parse(panel));
/** A panel left its place for good: what it holds outside its view ends. */
export const closed = (panel: Panel, where: Where) => kindOf(panel).closed?.(panel, where);

export function PanelContent(props: PanelProps<Panel>) {
  // A key is of one kind for good, so its content's component is chosen once.
  const Content = kindOf(props.panel).Content;
  return <Contained what="This panel"><Content host={props.host} workspace={props.workspace} session={props.session} draft={props.draft} panel={props.panel} open={props.open} replace={props.replace} retitle={props.retitle} close={props.close} focusable={props.focusable} viewKey={props.viewKey} shown={props.shown} /></Contained>;
}
