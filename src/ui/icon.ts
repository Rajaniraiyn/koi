// Koi's icons, by what they mean: `import * as icon from "../ui/icon"`, then `icon.newChat`, `icon.close`. A call site
// names a meaning, never a library. Every OS draws Lucide, one set with one stroke and keyline everywhere; each meaning
// also carries its SF Symbol for what Apple's frameworks draw themselves (`icon-sets/draw.ts`). Each is a plain SVG
// string, so it goes wherever an icon goes: `Icon`/`Glyph`, an `Action`, a menu item, a tab bar.
//
// Brand marks (`icons.ts`) and harnesses' marks (`harness-icon.ts`) stay what they are on every OS.
// `icon.preview.tsx` shows every one.
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Ban,
  Bot,
  Brain,
  Camera,
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsDownUp,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleX,
  Clock,
  Columns2,
  Command,
  Copy,
  Cpu,
  Ellipsis,
  EllipsisVertical,
  ExternalLink,
  Eye,
  EyeOff,
  FileDiff,
  FileDown,
  FilePen,
  FileQuestion,
  FileSearch,
  FileText,
  Fish,
  Folder,
  FolderGit2,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  FolderTree,
  GitBranch,
  Globe,
  Image,
  ImagePlus,
  Info,
  KeyRound,
  Keyboard,
  Laptop,
  Layers2,
  LayoutGrid,
  Link,
  ListChecks,
  LoaderCircle,
  Lock,
  Maximize2,
  MessageCircleQuestion,
  MessageSquare,
  MessageSquareDashed,
  Mic,
  Minimize2,
  Monitor,
  MonitorSmartphone,
  Moon,
  Network,
  Palette,
  PanelBottom,
  PanelLeft,
  PanelLeftOpen,
  PanelRight,
  Paperclip,
  Pencil,
  Pin,
  Plug,
  Plus,
  QrCode,
  RotateCcw,
  RotateCw,
  Rows2,
  Search,
  Server,
  Settings,
  Share,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Space,
  Smartphone,
  Sparkles,
  Square,
  SquarePen,
  SquareSlash,
  SquareTerminal,
  Star,
  Sun,
  SunMoon,
  TextQuote,
  Trash2,
  TriangleAlert,
  Unlink,
  Unplug,
  Wrench,
  X,
  Zap,
} from "nsh-icon-lucide";
import { conventions } from "../lib/traits";
import { draw } from "./icon-sets/draw";
import { DrawerMenu } from "./icons";

// Actions.

/** Archive a session; the sidebar's Archived. */
export const archive = draw({ sf: "archivebox", lucide: Archive });
/** Bring an archived session back. */
export const unarchive = draw({ sf: "arrow.uturn.backward", lucide: ArchiveRestore });
/** Save a copy to a file (export a transcript). */
export const exportFile = draw({ sf: "square.and.arrow.down", lucide: FileDown });
/** Quote lines into the prompt. */
export const quote = draw({ sf: "quote.bubble", lucide: TextQuote });
/** A new session, and only that: compose, as Mail's, Messages' and ChatGPT's (SF `square.and.pencil`, Fluent's
 * Compose, Material's edit-square). Never a plus (DESIGN.md, "Icons"). */
export const newChat = draw({ sf: "square.and.pencil", lucide: SquarePen, cell: "✎" });
/** Adds an item to the collection it stands at the end of or for: a tab after the tabs, a machine to the machines,
 * files to the prompt. Never a new session. A collection with a mark of its own adds with it (`addFolder`). */
export const add = draw({ sf: "plus", lucide: Plus, cell: "+" });
export const close = draw({ sf: "xmark", lucide: X, cell: "✕" });
/** Edits what is there (a queued prompt, a draft waiting unsent); not compose. */
export const edit = draw({ sf: "pencil", lucide: Pencil });
export const copy = draw({ sf: "doc.on.doc", lucide: Copy });
/** Delete (`delete` is a reserved word). */
export const remove = draw({ sf: "trash", lucide: Trash2 });
export const share = draw({ sf: "square.and.arrow.up", lucide: Share });
export const search = draw({ sf: "magnifyingglass", lucide: Search });
export const refresh = draw({ sf: "arrow.clockwise", lucide: RotateCw });
export const reset = draw({ sf: "arrow.counterclockwise", lucide: RotateCcw });
/** Send the prompt; the same drawing as `arrowUp`, named for what it does. */
export const send = draw({ sf: "arrow.up", lucide: ArrowUp });
/** Stop the agent; a stopped session. */
export const stop = draw({ sf: "stop", lucide: Square });
/** Interrupt the agent with a queued prompt (steer). */
export const interrupt = draw({ sf: "bolt", lucide: Zap });
export const attach = draw({ sf: "paperclip", lucide: Paperclip });
export const image = draw({ sf: "photo", lucide: Image });
export const addImage = draw({ sf: "photo.badge.plus", lucide: ImagePlus });
export const camera = draw({ sf: "camera", lucide: Camera });
export const microphone = draw({ sf: "mic", lucide: Mic });
export const openExternal = draw({ sf: "arrow.up.right.square", lucide: ExternalLink });
export const link = draw({ sf: "link", lucide: Link });
/** Forget a machine. */
export const unlink = draw({ sf: "minus.circle", lucide: Unlink });
export const pin = draw({ sf: "pin", lucide: Pin });
export const favorite = draw({ sf: "star", lucide: Star });

// Windows, panes and panels.

export const maximize = draw({ sf: "arrow.up.left.and.arrow.down.right", lucide: Maximize2 });
export const minimize = draw({ sf: "arrow.down.right.and.arrow.up.left", lucide: Minimize2 });
/** Collapse every disclosure at once. */
export const collapseAll = draw({ sf: "rectangle.compress.vertical", lucide: ChevronsDownUp });
export const splitRight = draw({ sf: "rectangle.split.2x1", lucide: Columns2 });
export const splitDown = draw({ sf: "rectangle.split.1x2", lucide: Rows2 });
/** The sidebar beside the content (show or hide it). */
export const sidebar = draw({ sf: "sidebar.left", lucide: PanelLeft, cell: "☰" });
/** The sidebar, hidden: what shows it. Lucide draws the opening arrow; the other sets' sidebar mark says it already. */
export const showSidebar = draw({ sf: "sidebar.left", lucide: PanelLeftOpen, cell: "☰" });
/** A phone's sessions drawer: Koi's two lines on Apple and in Lucide's place, the OS's menu button elsewhere. */
export const drawer = draw({ sf: "line.3.horizontal", lucide: DrawerMenu, cell: "☰" });
export const panelRight = draw({ sf: "sidebar.right", lucide: PanelRight });
export const panelBottom = draw({ sf: "rectangle.bottomthird.inset.filled", lucide: PanelBottom });
/** The panel launcher: every kind of panel. */
export const panels = draw({ sf: "square.grid.2x2", lucide: LayoutGrid });

// The app's places and settings.

export const terminal = draw({ sf: "apple.terminal", lucide: SquareTerminal });
/** Whitespace (show or hide its changes). */
export const whitespace = draw({ sf: "space", lucide: Space });
/** The command palette. */
export const command = draw({ sf: "command", lucide: Command });
/** An agent's slash command. */
export const slashCommand = draw({ sf: "chevron.left.forwardslash.chevron.right", lucide: SquareSlash });
export const keyboard = draw({ sf: "keyboard", lucide: Keyboard });
export const settings = draw({ sf: "gearshape", lucide: Settings, cell: "⚙" });
/** A group of settings or controls (General, the composer's controls). */
export const options = draw({ sf: "slider.horizontal.3", lucide: SlidersHorizontal });
export const appearance = draw({ sf: "paintpalette", lucide: Palette });
export const info = draw({ sf: "info.circle", lucide: Info });
export const usage = draw({ sf: "chart.bar", lucide: ChartNoAxesColumn });
export const lightMode = draw({ sf: "sun.max", lucide: Sun });
export const darkMode = draw({ sf: "moon", lucide: Moon });
/** Follow the system's light or dark appearance. */
export const systemMode = draw({ sf: "circle.lefthalf.filled", lucide: SunMoon });
export const show = draw({ sf: "eye", lucide: Eye });
export const hide = draw({ sf: "eye.slash", lucide: EyeOff });

// Machines and connections.

/** This machine and the devices that drive it. */
export const devices = draw({ sf: "laptopcomputer.and.iphone", lucide: MonitorSmartphone });
export const desktop = draw({ sf: "desktopcomputer", lucide: Monitor });
export const laptop = draw({ sf: "laptopcomputer", lucide: Laptop });
export const phone = draw({ sf: "iphone", lucide: Smartphone });
export const server = draw({ sf: "server.rack", lucide: Server });
/** A machine that cannot be reached. */
export const disconnected = draw({ sf: "bolt.horizontal.circle", lucide: Unplug });
/** An MCP server's tool. */
export const plugin = draw({ sf: "powerplug", lucide: Plug });
export const signIn = draw({ sf: "key", lucide: KeyRound });
export const qrCode = draw({ sf: "qrcode", lucide: QrCode });
export const web = draw({ sf: "globe", lucide: Globe });
/** Ask-first permissions; a secure page. */
export const locked = draw({ sf: "lock", lucide: Lock });
/** A machine reached through Koi itself. */
export const koi = draw({ sf: "fish", lucide: Fish });

// Files and workspaces.

export const file = draw({ sf: "doc.text", lucide: FileText });
/** A file the agent wrote or edited. */
export const fileEdit = draw({ sf: "pencil.line", lucide: FilePen });
export const fileSearch = draw({ sf: "doc.text.magnifyingglass", lucide: FileSearch });
export const fileUnknown = draw({ sf: "doc.questionmark", lucide: FileQuestion });
export const diff = draw({ sf: "plus.forwardslash.minus", lucide: FileDiff });
export const folder = draw({ sf: "folder", lucide: Folder });
export const folderOpen = draw({ sf: "folder", lucide: FolderOpen });
/** Adds a workspace (a folder) to a machine. */
export const addFolder = draw({ sf: "folder.badge.plus", lucide: FolderPlus });
export const removeFolder = draw({ sf: "folder.badge.minus", lucide: FolderMinus });
export const fileTree = draw({ sf: "list.bullet.indent", lucide: FolderTree });
/** A Git repository. */
export const repository = draw({ sf: "shippingbox", lucide: FolderGit2 });
export const branch = draw({ sf: "arrow.triangle.branch", lucide: GitBranch });

// Sessions and agents' work.

export const chat = draw({ sf: "bubble.left", lucide: MessageSquare });
/** A session without a workspace. */
export const scratch = draw({ sf: "text.bubble", lucide: MessageSquareDashed });
/** The agent asks the user. */
export const question = draw({ sf: "questionmark.bubble", lucide: MessageCircleQuestion });
/** An agent or subagent. */
export const agent = draw({ sf: "person.crop.circle", lucide: Bot });
export const model = draw({ sf: "cpu", lucide: Cpu });
export const thinking = draw({ sf: "brain", lucide: Brain });
export const skill = draw({ sf: "sparkles", lucide: Sparkles });
export const tool = draw({ sf: "wrench.and.screwdriver", lucide: Wrench });
/** A plan or todo list; plan mode. */
export const plan = draw({ sf: "checklist", lucide: ListChecks });
/** Work delegated to another machine. */
export const delegation = draw({ sf: "point.3.connected.trianglepath.dotted", lucide: Network });

// Permission modes.

export const permission = draw({ sf: "shield", lucide: Shield });
/** Permissions approved automatically. */
export const permissionAuto = draw({ sf: "checkmark.shield", lucide: ShieldCheck });
/** Permissions bypassed. */
export const permissionBypass = draw({ sf: "shield.slash", lucide: ShieldOff });
/** A mode with risky permissions. */
export const permissionRisky = draw({ sf: "exclamationmark.shield", lucide: ShieldAlert });

// States.

export const done = draw({ sf: "checkmark.circle", lucide: CircleCheck });
export const pending = draw({ sf: "circle", lucide: Circle });
/** A todo in progress. */
export const inProgress = draw({ sf: "smallcircle.filled.circle", lucide: CircleDot });
/** Queued, not started. */
export const queued = draw({ sf: "circle.dashed", lucide: CircleDashed });
export const failed = draw({ sf: "xmark.circle", lucide: CircleX, cell: "✕" });
/** An error to read. */
export const alert = draw({ sf: "exclamationmark.circle", lucide: CircleAlert, cell: "!" });
export const warning = draw({ sf: "exclamationmark.triangle", lucide: TriangleAlert });
/** Denied unless approved beforehand. */
export const blocked = draw({ sf: "nosign", lucide: Ban });
/** Waiting; a queued prompt. */
export const waiting = draw({ sf: "clock", lucide: Clock });
/** Cards stacked one behind another (the composer's tray as a deck). */
export const stack = draw({ sf: "square.stack", lucide: Layers2 });
export const check = draw({ sf: "checkmark", lucide: Check, cell: "✓" });
/** Loading (`Spinner` turns it). */
export const loading = draw({ lucide: LoaderCircle });

// Directions: marks whose meaning is their direction (a disclosure, a scroll, a step).

export const chevronDown = draw({ sf: "chevron.down", lucide: ChevronDown, cell: "▾" });
export const chevronUp = draw({ sf: "chevron.up", lucide: ChevronUp });
export const chevronLeft = draw({ sf: "chevron.backward", lucide: ChevronLeft });
export const chevronRight = draw({ sf: "chevron.forward", lucide: ChevronRight, cell: "▸" });
export const arrowUp = draw({ sf: "arrow.up", lucide: ArrowUp });
export const arrowDown = draw({ sf: "arrow.down", lucide: ArrowDown });
export const arrowLeft = draw({ sf: "arrow.backward", lucide: ArrowLeft });
export const arrowRight = draw({ sf: "arrow.forward", lucide: ArrowRight });

/** An overflow menu: the OS's dots (`conventions.overflowIcon`), vertical on Android and GNOME, horizontal elsewhere. */
export const more = draw(
  conventions.overflowIcon === "vertical"
    ? { sf: "ellipsis", lucide: EllipsisVertical, cell: "⋯" }
    : { sf: "ellipsis", lucide: Ellipsis, cell: "⋯" },
);

/** Back: iOS's and macOS's chevron, an arrow elsewhere (`conventions.backIcon`). */
export const back = conventions.backIcon === "chevron" ? chevronLeft : arrowLeft;
