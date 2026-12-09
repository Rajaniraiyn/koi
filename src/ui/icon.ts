// Koi's icons, by what they mean: `import * as icon from "../ui/icon"`, then `icon.newChat`, `icon.close`. A call site
// names a meaning, never a library; each meaning is drawn in the OS's own design language where it is open (Material
// Symbols on Android, Fluent System Icons on Windows) and in Lucide elsewhere (macOS's and iOS's views, Linux, the
// web), and carries its SF Symbol for what Apple's frameworks draw themselves (`icon-sets/draw.ts`). Each is a plain
// SVG string, so it goes wherever an icon goes: `Icon`/`Glyph`, an `Action`, a menu item, a tab bar. A meaning whose
// control can be selected (a settings page, a toggle) names its selected drawing too (`Drawings.selected`), which
// `Icon`'s `selected` shows: Material's filled symbol on Android.
//
// Brand marks (`icons.ts`) and harnesses' marks (`harness-icon.ts`) stay what they are on every OS.
// `icon.preview.tsx` shows every one in every set.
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
import * as fluent from "./icon-sets/fluent";
import * as material from "./icon-sets/material";
import { draw } from "./icon-sets/draw";
import { DrawerMenu } from "./icons";

// Actions.

/** Archive a session; the sidebar's Archived. */
export const archive = draw({ sf: "archivebox", material: material.Archive, fluent: fluent.Archive, lucide: Archive });
/** Bring an archived session back. */
export const unarchive = draw({ sf: "arrow.uturn.backward", material: material.Unarchive, fluent: fluent.ArchiveArrowBack, lucide: ArchiveRestore });
/** Save a copy to a file (export a transcript). */
export const exportFile = draw({ sf: "square.and.arrow.down", material: material.FileSave, fluent: fluent.DocumentArrowDown, lucide: FileDown });
/** Quote lines into the prompt. */
export const quote = draw({ sf: "quote.bubble", material: material.FormatQuote, fluent: fluent.CommentQuote, lucide: TextQuote });
/** A new session (a compose mark, as Mail's and Messages'). */
export const newChat = draw({ sf: "square.and.pencil", material: material.EditSquare, fluent: fluent.Compose, lucide: SquarePen, cell: "+" });
export const add = draw({ sf: "plus", material: material.Add, fluent: fluent.Add, lucide: Plus, cell: "+" });
export const close = draw({ sf: "xmark", material: material.Close, fluent: fluent.Dismiss, lucide: X, cell: "✕" });
export const edit = draw({ sf: "pencil", material: material.Edit, fluent: fluent.Edit, lucide: Pencil });
export const copy = draw({ sf: "doc.on.doc", material: material.ContentCopy, fluent: fluent.Copy, lucide: Copy });
/** Delete (`delete` is a reserved word). */
export const remove = draw({ sf: "trash", material: material.Delete, fluent: fluent.Delete, lucide: Trash2 });
export const share = draw({ sf: "square.and.arrow.up", material: material.Share, fluent: fluent.Share, lucide: Share });
export const search = draw({ sf: "magnifyingglass", material: material.Search, fluent: fluent.Search, lucide: Search });
export const refresh = draw({ sf: "arrow.clockwise", material: material.Refresh, fluent: fluent.ArrowClockwise, lucide: RotateCw });
export const reset = draw({ sf: "arrow.counterclockwise", material: material.ResetSettings, fluent: fluent.ArrowCounterclockwise, lucide: RotateCcw });
/** Send the prompt; the same drawing as `arrowUp`, named for what it does. */
export const send = draw({ sf: "arrow.up", material: material.ArrowUpward, fluent: fluent.ArrowUp, lucide: ArrowUp });
/** Stop the agent; a stopped session. */
export const stop = draw({ sf: "stop", material: material.Stop, fluent: fluent.Stop, lucide: Square });
/** Interrupt the agent with a queued prompt (steer). */
export const interrupt = draw({ sf: "bolt", material: material.Bolt, fluent: fluent.Flash, lucide: Zap });
export const attach = draw({ sf: "paperclip", material: material.AttachFile, fluent: fluent.Attach, lucide: Paperclip });
export const image = draw({ sf: "photo", material: material.Image, fluent: fluent.Image, lucide: Image });
export const addImage = draw({ sf: "photo.badge.plus", material: material.AddPhotoAlternate, fluent: fluent.ImageAdd, lucide: ImagePlus });
export const camera = draw({ sf: "camera", material: material.PhotoCamera, fluent: fluent.Camera, lucide: Camera });
export const microphone = draw({ sf: "mic", material: material.Mic, fluent: fluent.Mic, lucide: Mic });
export const openExternal = draw({ sf: "arrow.up.right.square", material: material.OpenInNew, fluent: fluent.Open, lucide: ExternalLink });
export const link = draw({ sf: "link", material: material.Link, fluent: fluent.Link, lucide: Link });
/** Forget a machine. */
export const unlink = draw({ sf: "minus.circle", material: material.LinkOff, fluent: fluent.LinkDismiss, lucide: Unlink });
export const pin = draw({ sf: "pin", material: material.Keep, fluent: fluent.Pin, lucide: Pin });
export const favorite = draw({ sf: "star", material: material.Star, fluent: fluent.Star, lucide: Star });

// Windows, panes and panels.

export const maximize = draw({ sf: "arrow.up.left.and.arrow.down.right", material: material.OpenInFull, fluent: fluent.FullScreenMaximize, lucide: Maximize2 });
export const minimize = draw({ sf: "arrow.down.right.and.arrow.up.left", material: material.CloseFullscreen, fluent: fluent.FullScreenMinimize, lucide: Minimize2 });
/** Collapse every disclosure at once. */
export const collapseAll = draw({ sf: "rectangle.compress.vertical", material: material.UnfoldLess, fluent: fluent.ArrowMinimizeVertical, lucide: ChevronsDownUp });
export const splitRight = draw({ sf: "rectangle.split.2x1", material: material.SplitscreenRight, fluent: fluent.SplitVertical, lucide: Columns2 });
export const splitDown = draw({ sf: "rectangle.split.1x2", material: material.SplitscreenBottom, fluent: fluent.SplitHorizontal, lucide: Rows2 });
/** The sidebar beside the content (show or hide it). */
export const sidebar = draw({ sf: "sidebar.left", material: material.LeftPanelOpen, fluent: fluent.PanelLeft, lucide: PanelLeft, cell: "☰" });
/** The sidebar, hidden: what shows it. Lucide draws the opening arrow; the other sets' sidebar mark says it already. */
export const showSidebar = draw({ sf: "sidebar.left", material: material.LeftPanelOpen, fluent: fluent.PanelLeft, lucide: PanelLeftOpen, cell: "☰" });
/** A phone's sessions drawer: Koi's two lines on Apple and in Lucide's place, the OS's menu button elsewhere. */
export const drawer = draw({ sf: "line.3.horizontal", material: material.Menu, fluent: fluent.Navigation, lucide: DrawerMenu, cell: "☰" });
export const panelRight = draw({ sf: "sidebar.right", material: material.RightPanelOpen, fluent: fluent.PanelRight, lucide: PanelRight });
export const panelBottom = draw({ sf: "rectangle.bottomthird.inset.filled", material: material.BottomPanelOpen, fluent: fluent.PanelBottom, lucide: PanelBottom });
/** The panel launcher: every kind of panel. */
export const panels = draw({ sf: "square.grid.2x2", material: material.GridView, fluent: fluent.Grid, lucide: LayoutGrid });

// The app's places and settings.

export const terminal = draw({ sf: "apple.terminal", material: material.Terminal, fluent: fluent.WindowConsole, lucide: SquareTerminal });
/** Whitespace (show or hide its changes). */
export const whitespace = draw({ sf: "space", material: material.SpaceBar, selected: { material: material.SpaceBarFilled }, fluent: fluent.Spacebar, lucide: Space });
/** The command palette. */
export const command = draw({ sf: "command", material: material.ManageSearch, fluent: fluent.SearchSquare, lucide: Command });
/** An agent's slash command. */
export const slashCommand = draw({ sf: "chevron.left.forwardslash.chevron.right", material: material.Code, fluent: fluent.Code, lucide: SquareSlash });
export const keyboard = draw({ sf: "keyboard", material: material.Keyboard, selected: { material: material.KeyboardFilled }, fluent: fluent.Keyboard, lucide: Keyboard });
export const settings = draw({ sf: "gearshape", material: material.Settings, selected: { material: material.SettingsFilled }, fluent: fluent.Settings, lucide: Settings, cell: "⚙" });
/** A group of settings or controls (General, the composer's controls). */
export const options = draw({ sf: "slider.horizontal.3", material: material.Tune, selected: { material: material.TuneFilled }, fluent: fluent.Options, lucide: SlidersHorizontal });
export const appearance = draw({ sf: "paintpalette", material: material.Palette, selected: { material: material.PaletteFilled }, fluent: fluent.Color, lucide: Palette });
export const info = draw({ sf: "info.circle", material: material.Info, selected: { material: material.InfoFilled }, fluent: fluent.Info, lucide: Info });
export const usage = draw({ sf: "chart.bar", material: material.BarChart, selected: { material: material.BarChartFilled }, fluent: fluent.DataBarVertical, lucide: ChartNoAxesColumn });
export const lightMode = draw({ sf: "sun.max", material: material.LightMode, fluent: fluent.WeatherSunny, lucide: Sun });
export const darkMode = draw({ sf: "moon", material: material.DarkMode, fluent: fluent.WeatherMoon, lucide: Moon });
/** Follow the system's light or dark appearance. */
export const systemMode = draw({ sf: "circle.lefthalf.filled", material: material.Contrast, fluent: fluent.DarkTheme, lucide: SunMoon });
export const show = draw({ sf: "eye", material: material.Visibility, fluent: fluent.Eye, lucide: Eye });
export const hide = draw({ sf: "eye.slash", material: material.VisibilityOff, fluent: fluent.EyeOff, lucide: EyeOff });

// Machines and connections.

/** This machine and the devices that drive it. */
export const devices = draw({ sf: "laptopcomputer.and.iphone", material: material.Devices, selected: { material: material.DevicesFilled }, fluent: fluent.PhoneLaptop, lucide: MonitorSmartphone });
export const desktop = draw({ sf: "desktopcomputer", material: material.DesktopWindows, fluent: fluent.Desktop, lucide: Monitor });
export const laptop = draw({ sf: "laptopcomputer", material: material.Laptop, fluent: fluent.Laptop, lucide: Laptop });
export const phone = draw({ sf: "iphone", material: material.Smartphone, fluent: fluent.Phone, lucide: Smartphone });
export const server = draw({ sf: "server.rack", material: material.Dns, fluent: fluent.Server, lucide: Server });
/** A machine that cannot be reached. */
export const disconnected = draw({ sf: "bolt.horizontal.circle", material: material.PowerOff, fluent: fluent.PlugDisconnected, lucide: Unplug });
/** An MCP server's tool. */
export const plugin = draw({ sf: "powerplug", material: material.Power, fluent: fluent.PlugConnected, lucide: Plug });
export const signIn = draw({ sf: "key", material: material.Key, fluent: fluent.Key, lucide: KeyRound });
export const qrCode = draw({ sf: "qrcode", material: material.QrCode, fluent: fluent.QrCode, lucide: QrCode });
export const web = draw({ sf: "globe", material: material.Globe, fluent: fluent.Globe, lucide: Globe });
/** Ask-first permissions; a secure page. */
export const locked = draw({ sf: "lock", material: material.Lock, fluent: fluent.LockClosed, lucide: Lock });
/** A machine reached through Koi itself. */
export const koi = draw({ sf: "fish", lucide: Fish });

// Files and workspaces.

export const file = draw({ sf: "doc.text", material: material.Description, fluent: fluent.Document, lucide: FileText });
/** A file the agent wrote or edited. */
export const fileEdit = draw({ sf: "pencil.line", material: material.EditDocument, fluent: fluent.DocumentEdit, lucide: FilePen });
export const fileSearch = draw({ sf: "doc.text.magnifyingglass", material: material.FindInPage, fluent: fluent.DocumentSearch, lucide: FileSearch });
export const fileUnknown = draw({ sf: "doc.questionmark", material: material.UnknownDocument, fluent: fluent.DocumentQuestionMark, lucide: FileQuestion });
export const diff = draw({ sf: "plus.forwardslash.minus", material: material.Difference, fluent: fluent.DocumentBulletListMultiple, lucide: FileDiff });
export const folder = draw({ sf: "folder", material: material.Folder, fluent: fluent.Folder, lucide: Folder });
export const folderOpen = draw({ sf: "folder", material: material.FolderOpen, fluent: fluent.FolderOpen, lucide: FolderOpen });
export const addFolder = draw({ sf: "folder.badge.plus", material: material.CreateNewFolder, fluent: fluent.FolderAdd, lucide: FolderPlus });
export const removeFolder = draw({ sf: "folder.badge.minus", material: material.FolderOff, fluent: fluent.FolderProhibited, lucide: FolderMinus });
export const fileTree = draw({ sf: "list.bullet.indent", material: material.AccountTree, fluent: fluent.TextBulletListTree, lucide: FolderTree });
/** A Git repository. */
export const repository = draw({ sf: "shippingbox", material: material.Source, fluent: fluent.FolderLink, lucide: FolderGit2 });
export const branch = draw({ sf: "arrow.triangle.branch", material: material.ForkRight, fluent: fluent.BranchFork, lucide: GitBranch });

// Sessions and agents' work.

export const chat = draw({ sf: "bubble.left", material: material.ChatBubble, fluent: fluent.Chat, lucide: MessageSquare });
/** A session without a workspace. */
export const scratch = draw({ sf: "text.bubble", material: material.Sms, fluent: fluent.ChatEmpty, lucide: MessageSquareDashed });
/** The agent asks the user. */
export const question = draw({ sf: "questionmark.bubble", material: material.ContactSupport, fluent: fluent.ChatBubblesQuestion, lucide: MessageCircleQuestion });
/** An agent or subagent. */
export const agent = draw({ sf: "person.crop.circle", material: material.SmartToy, selected: { material: material.SmartToyFilled }, fluent: fluent.Bot, lucide: Bot });
export const model = draw({ sf: "cpu", material: material.Memory, fluent: fluent.DeveloperBoard, lucide: Cpu });
export const thinking = draw({ sf: "brain", material: material.Psychology, fluent: fluent.BrainCircuit, lucide: Brain });
export const skill = draw({ sf: "sparkles", material: material.AutoAwesome, fluent: fluent.Sparkle, lucide: Sparkles });
export const tool = draw({ sf: "wrench.and.screwdriver", material: material.Build, fluent: fluent.Wrench, lucide: Wrench });
/** A plan or todo list; plan mode. */
export const plan = draw({ sf: "checklist", material: material.Checklist, fluent: fluent.TaskListLtr, lucide: ListChecks });
/** Work delegated to another machine. */
export const delegation = draw({ sf: "point.3.connected.trianglepath.dotted", material: material.Hub, fluent: fluent.Organization, lucide: Network });

// Permission modes.

export const permission = draw({ sf: "shield", material: material.Shield, fluent: fluent.Shield, lucide: Shield });
/** Permissions approved automatically. */
export const permissionAuto = draw({ sf: "checkmark.shield", material: material.VerifiedUser, fluent: fluent.ShieldTask, lucide: ShieldCheck });
/** Permissions bypassed. */
export const permissionBypass = draw({ sf: "shield.slash", material: material.RemoveModerator, fluent: fluent.ShieldDismiss, lucide: ShieldOff });
/** A mode with risky permissions. */
export const permissionRisky = draw({ sf: "exclamationmark.shield", material: material.GppMaybe, fluent: fluent.ShieldError, lucide: ShieldAlert });

// States.

export const done = draw({ sf: "checkmark.circle", material: material.CheckCircle, fluent: fluent.CheckmarkCircle, lucide: CircleCheck });
export const pending = draw({ sf: "circle", material: material.RadioButtonUnchecked, fluent: fluent.Circle, lucide: Circle });
/** A todo in progress. */
export const inProgress = draw({ sf: "smallcircle.filled.circle", material: material.RadioButtonChecked, fluent: fluent.Record, lucide: CircleDot });
/** Queued, not started. */
export const queued = draw({ sf: "circle.dashed", material: material.Pending, fluent: fluent.CircleHint, lucide: CircleDashed });
export const failed = draw({ sf: "xmark.circle", material: material.Cancel, fluent: fluent.DismissCircle, lucide: CircleX, cell: "✕" });
/** An error to read. */
export const alert = draw({ sf: "exclamationmark.circle", material: material.Error, fluent: fluent.ErrorCircle, lucide: CircleAlert, cell: "!" });
export const warning = draw({ sf: "exclamationmark.triangle", material: material.Warning, fluent: fluent.Warning, lucide: TriangleAlert });
/** Denied unless approved beforehand. */
export const blocked = draw({ sf: "nosign", material: material.Block, fluent: fluent.Prohibited, lucide: Ban });
/** Waiting; a queued prompt. */
export const waiting = draw({ sf: "clock", material: material.Schedule, fluent: fluent.Clock, lucide: Clock });
export const check = draw({ sf: "checkmark", material: material.Check, fluent: fluent.Checkmark, lucide: Check, cell: "✓" });
/** Loading (`Spinner` turns it). */
export const loading = draw({ material: material.ProgressActivity, fluent: fluent.SpinnerIos, lucide: LoaderCircle });

// Directions: marks whose meaning is their direction (a disclosure, a scroll, a step).

export const chevronDown = draw({ sf: "chevron.down", material: material.KeyboardArrowDown, fluent: fluent.ChevronDown, lucide: ChevronDown, cell: "▾" });
export const chevronUp = draw({ sf: "chevron.up", material: material.KeyboardArrowUp, fluent: fluent.ChevronUp, lucide: ChevronUp });
export const chevronLeft = draw({ sf: "chevron.backward", material: material.ChevronLeft, fluent: fluent.ChevronLeft, lucide: ChevronLeft });
export const chevronRight = draw({ sf: "chevron.forward", material: material.ChevronRight, fluent: fluent.ChevronRight, lucide: ChevronRight, cell: "▸" });
export const arrowUp = draw({ sf: "arrow.up", material: material.ArrowUpward, fluent: fluent.ArrowUp, lucide: ArrowUp });
export const arrowDown = draw({ sf: "arrow.down", material: material.ArrowDownward, fluent: fluent.ArrowDown, lucide: ArrowDown });
export const arrowLeft = draw({ sf: "arrow.backward", material: material.ArrowBack, fluent: fluent.ArrowLeft, lucide: ArrowLeft });
export const arrowRight = draw({ sf: "arrow.forward", material: material.ArrowForward, fluent: fluent.ArrowRight, lucide: ArrowRight });

/** An overflow menu: the OS's dots (`conventions.overflowIcon`), vertical on Android and GNOME, horizontal elsewhere. */
export const more = draw(
  conventions.overflowIcon === "vertical"
    ? { sf: "ellipsis", material: material.MoreVert, fluent: fluent.MoreVertical, lucide: EllipsisVertical, cell: "⋯" }
    : { sf: "ellipsis", material: material.MoreHoriz, fluent: fluent.MoreHorizontal, lucide: Ellipsis, cell: "⋯" },
);

/** Back: iOS's and macOS's chevron, an arrow elsewhere (`conventions.backIcon`). */
export const back = conventions.backIcon === "chevron" ? chevronLeft : arrowLeft;
