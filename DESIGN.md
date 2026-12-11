# Room, input and overlays

Each property has one owner axis, and axes combine only where the platforms do (the composer is the model: its shape
follows its own width, its completion list pointer × room, its keyboard etiquette finger × no hardware keyboard).

- **Window decides overlays, container decides content.** What overlays the whole surface (the structure: one pane and a
  drawer or panes side by side; sheet or anchored; dialogs, drawers, toasts) reads the window: `windowClass()`,
  `structure()`, `stacked()`, `short()`, `overlayForm()`. What sits inside a pane (chips, labels, grids, inline or
  stacked rows, density) reads its container: `room()` in a `Region`, or `@container` with `@max-narrow:`,
  `@max-medium:`, `@max-expanded:` classes.
- **Room** (`ui/space.tsx`): Material's classes. Width compact < 600, medium < 840, expanded < 1200, large (nsh.json's
  breakpoints and container sizes); height compact < 480, medium < 900, expanded. iOS follows UIKit's size classes for
  compact against regular. The width owns the structure, the height the chrome, and a compact height demotes the
  structure one class: a phone on its side (852×393) and a 1000×450 window take one pane and the drawer; a 757×900 tile
  and a 1300×450 window keep the sidebar.
- **Input** (`lib/input.ts`): `direct()` a finger or pen (swipes, sheets, long-press actions, tap-to-open); `coarse()` a
  finger (targets, slop, soft-keyboard etiquette); `hovering()` a hover actually seen (washes, tooltips, `reveal()`,
  rest-to-open); `keyed()` the keyboard caused this (anchored, no motion); `hardwareKeyboard()` a keyboard is typing.
- **Overlays** (`ui/surface.ts`, decided as a surface opens and held while open):

  | Opened by | Window | Actions | Choice | Details | Form |
  |---|---|---|---|---|---|
  | keyboard | any | menu, at once | popover, at once | popover, at once | dialog |
  | right click | any | OS menu (macOS, Windows), else drawn menu at the pointer | | | |
  | mouse, trackpad | any | menu | popover | popover | dialog |
  | finger, pen | compact width | sheet | sheet (iOS short list: system menu) | sheet | sheet |
  | finger, pen | medium+ width | menu at the finger, touch padding | popover | popover | dialog |
  | finger, pen | medium+ width, compact height | menu at the finger | popover; long list: full-height sheet | popover | dialog |

  nsh's menus are always told `presentation="popover"`: Koi owns the sheet. Sheets inset their content by
  `--sheet-inset` (16, 24 from medium), popovers and menus their rows by `--popover-inset` (4 pointer, 8 finger).
- **Gestures** follow `direct()` and the layout's direction: the drawer and the panels page swipe for a finger or a pen,
  mirrored in right-to-left languages (`rightToLeft()`).
- **The OS only where something is native** (`lib/traits.ts`): its window controls (the traffic lights' offset), its
  materials and what they can draw (`windowBackdrop`, `visualEffects`, `blurs`, `overlaysBlur`: a feature asks what the
  material can do, never which OS it is), its conventions (`conventions`: context menus, dialog button order, settings'
  grouping and search placement, wording such as "Find a setting"), its type scale and radii (`theme/tokens.ts`
  `familyTokens`, `osTokens`), and workarounds for one platform's renderer, each naming its NSH issue. Everything else
  (heights, gaps, what shows on hover, what a size class shows) reads an axis above, so a Mac, a Linux desktop and a
  browser lay the sidebar, the rows and the menus out as Windows does, in their own type and corners.
- **Type names a role** (`ui/type.ts`: `body`, `label`, `meta`, `title`, `headline`), never Tailwind's fixed steps
  (`text-sm`, `text-xs`): the family and the OS set each role (macOS's 13 / 11, iOS's 17 / 13, the desktops' 14 / 12),
  so a menu item, a settings row and a sidebar title read at the OS's own size beside each other. The prompt's text and
  code spans keep their own sizes.

# Panels

A conversation's panels (a subagent, a file, changes, a page, a terminal) and the conversation itself are tabs of one
tree of tab groups in splits (`panels/layout.ts`, drawn by `panels/dock.tsx`), kept per conversation (`panels/index.ts`).
There are no docks on the pane's edges, no secondary sidebar, nothing to show or hide.

- **The conversation is a special tab.** Exactly one, never closed, never out of its window's tree; it drags between
  groups as any tab does, and alone in its group its header leads the rail.
- **Opening a panel** (a row, a link, the palette, the launcher's "Open a panel") puts it beside the conversation: a
  tab of the group across the nearest side-by-side split from the conversation's (the one after it first), else a
  group of its own to its right, the two sharing the room evenly. A group under the conversation is not beside it. A
  panel open already is shown where it is. Split right and down, a tab dragged to a group's edge, and New tab on a rail
  arrange the rest; Maximize zooms a group while there are several.
- **Room.** The window's width class decides how the tree shows, as it decides the sessions sidebar's docking, never
  the pane's own width: the sidebar shown, hidden or dragged never rearranges the panels. Expanded and wider, the tree
  as laid out. Medium (the sidebar docked beside a pane too narrow for two columns), every tab in one group in the
  tree's order, the conversation's among them, locked against drags; the tree waits as it was and comes back as the
  window widens, showing the tab chosen meanwhile. Stacked, the panels are a page over the conversation (the phone's
  panels page), brought up by the header's Panels, Mod+Alt+B or a swipe.
- **Keys.** Mod+\\ splits the active group with the launcher; Mod+` shows a terminal (the one in front, else a new one
  beside the conversation), focused; Mod+D shows the changes. None shows or hides a region.
- **Kept layouts** from before the one tree, with right and bottom docks, open with those docks' panels folded in
  beside the conversation, the right dock's over the bottom one's (`folded`, read by `slot.ts`).

# Composer tray

The cards over the composer (`composer/tray.tsx`): the shape keys to the room, the opening to the input.

| Room | Shape |
|---|---|
| Composer wide, room tall | Inset tab: inside the composer's corners, a pane's radius on top |
| Composer narrow (under `ownWidths.composer`), room tall | Wrap (Dribbble's "AI Input"): the composer's full width and radius, standing on behind its top corners; a notice reads as a muted kind and its text in ink |
| Room short (`room().height` compact), either width; two cards or more | Deck of the width's shape: the front card in the flow, the rest behind it lifted `deck.peek` and `deck.shrink` smaller, a toggle with the count at its end. A waiting or failing card is in front, else the newest. One card is no deck |

| Input | Fans the deck | Stacks it |
|---|---|---|
| Mouse, a pen hovering | Hover; a press on the toggle (or one the hover fanned) keeps it | Leaving (a hover's fan), the toggle, Escape, a press outside |
| Finger, pen on the glass | Tap anywhere on the deck or its toggle | The toggle, a tap outside |
| Keyboard | The focus reaching a card's action; Return on the toggle | Escape (the focus goes to the toggle), the focus leaving, the toggle |
| Screen reader | Not needed: every card stays in the tree in its order, behind or not; a live region says each new card | |

# Pending interactions

What the user must answer (a tool's approval, an agent's question) from the main agent or any subagent of the session,
background ones too, is one queue per session, oldest first (`conversation/pending.ts`), answered in a dock over the
composer (`composer/pending.tsx`), never only inline where it can scroll away. The setting is Settings, General,
Approvals and questions (`composer/pending-mode.ts`, kept like `keepInTray`).

| Mode | What shows |
|---|---|
| Pinned (default) | The front request is a card in the composer's tray (a `TrayCard`, so made as the tray's cards are, first in the stack), the requests behind it peeking out over its top as up to `deck.shown` edges, each narrower, with "N more" in its header. The composer under it stays usable |
| Replace composer | The front request takes the composer's place, in its material and width. The composer is one instance kept mounted and hidden (`display: none`), so its text, attachments and mode wait untouched and return when nothing is pending |

In both, the transcript keeps each request as a read-only record that says "Answer below" (`answersBelow` in `ToolScope`),
and turns into its answer when answered. One live form, not two: a second would be a second draft and a second owner of
Mod+Return and Escape. Where no dock stands (a subagent's panel, an agent on another machine), the part answers in place;
the host's chat is the one source of truth either way.

| Axis | Difference |
|---|---|
| Space: narrow | The card is the composer's width; its actions wrap (`Toolbar`, `ActionRow`) |
| Space: short height (`room().height` compact) | The card's content scrolls inside a cap (40 % of the window, 45 % otherwise) with its actions in reach; no edges (the count says it); the tray stacks it with its other cards as a deck |
| Input: finger, pen, mouse | The controls' own targets (a finger's `row`, a pointer's compact one) |
| Input: keyboard | Mod+Return allows and Escape denies the front approval (the keys the inline bar had); the focus lands on the front card's header when the prompt does not hold it (a person typing is not interrupted), moves to the next card as one is answered, and returns to the prompt when nothing waits |
| Screen reader | A live region that is always mounted says each new request and who raised it; every card is a named group saying its source |
| State | Each card says where it came from: Main agent, or Subagent and its name |

# Add a machine

- A finger or pen in a compact width opens Koi's shared bottom sheet, following the model and permission pickers (`overlayForm("form")`). The sheet slides in, follows a dismissal drag and settles or closes. Other openings use the shared dialog's fade. Both honor reduced motion.
- Opening keeps the chosen surface until dismissal. On touch, the software keyboard appears when a field is focused. The sheet rises above it, the form can scroll, and the actions stay at the bottom.
- Connection status and errors update in place. Success dismisses the surface through its normal closing motion.

# Usage and context

- A turn's usage line, a session's title and its ⋯ menu's Session usage open through `Reveal` or the shared dialog/sheet: the card grows from its trigger (`popupMotion`), the sheet slides up with its drag; a finger or pen in a compact width gets the sheet, a key the card at once (`ui/surface.ts`).
- The token mix's donut and the context ring sweep in over `durations.morph` (ease-out) when they first show; a changed value sweeps to its new angle (`motion.update`). The slice under the pointer lifts 3pt and the others dim on the plot's hover fade (`durations.quick`); the keys' step glides on `structural`.
- Picking a legend row lights it at once (a state, not a move) and the hole's text swaps with it; hover washes and the press fill are `states.ts`'s.
- Share bars and figures do not animate: they are read, not watched. nsh shows every plot motion at once under reduced motion.

# Motion

Koi's motion is native: every move below runs on the UI thread (transitions, motions, springs, layout animations,
shaders) and no JS runs per frame. The tokens are `src/ui/motion.ts`'s: `durations` (`quick` 150, `state` 200, `morph`
260, `beat` 60) and their `paced` classes, the structural critically damped spring (`structural`, at rest after
`settle`, 450 ms) and its layout transition `structuralMove`, `popupMotion`, `shared`, and the shimmer's pace. One gate
decides every layout move (`glides()`): reduced motion lands it at once, so does the keyboard's change (a shortcut, the
palette, Return on a focused button) but for the sidebar's slide, which Mod+B moves as its button does, and nothing
glides while a conversation streams (`streaming`), since a layout animation covers every frame of its commit and would
spring the growing rows.

## How a glide moves, and the text in it

`glide` is `LayoutAnimation.configureNext`: nsh lays the new state out once and springs each frame from where it was to
where it goes; text is set in its new lines from the first frame and never again on the way. A pane that widens shows
its longer lines as its edge reveals them; one that narrows shows its shorter lines at once, beside a strip its edge
closes over (nsh cannot reflow a subtree per frame: nsh #5398, `nsh-upstream.md`). Koi takes that as it is until nsh
does it: every stand-in was recorded and removed. Holding the content at its old width until the glide settled
(`Steady`, and again in round 3) traded it for one reflow of every paragraph at the end, a jump; laying the
conversation column out each frame from JS (`Reflows`, round 2) rewrapped the text every frame and made the collapse,
smooth as a plain glide, as choppy as the expand; stepping the whole slide from JS held the edge two frames on each
garbage collection (`gc` 25-36 ms in `--fps`); laying the sidebar's list out two frames ahead cost a frame of latency
and saved none.

At rest, the transcript keeps its end where it is at once when its rows change height (`List`'s
`maintainVisibleContentPosition` animates only while a turn streams): an animated follow answered every reflow with a
third of a second of drift.

A glide's first frame applies its commit, so what a commit carries is what keeps a glide from moving at once. The
sidebar's expand froze nine frames (recorded at real speed in a 757 pt window, then jumped 85 % of the way) because
its commit re-bound the composer's chords one key at a time, and each binding rebuilt GTK's whole shortcut table
(`overComposer`, `src/lib/keys.ts`, now binds them as one set). The rest of that churn was the composer making its
text area anew each time its width class changed (it lost the focus, unbound every key and bound it again): the text
area is a component whose props bind in place. A title bar's buttons leave the keyboard focus where it is
(`IconButton` `kind="bar"`, `KeepsFocus`), so showing the sidebar does not end the composer's editing. Keep commits
that start a glide free of keymap churn and of work that only follows from it. Frames and timelines:
`~/Pictures/koi-references/koi/sidebar-jank-2026-12-10/` (rounds 2 and 3: `round2/`, `round3/`).

## What moves is the same view

A layout animation moves frames, so only a view that stays is seen to move: one made anew at its new place is an
insertion, which nsh shows at once there (a scoped `animateLayout` animates no insertion or removal). A part that
changes place between two layouts keeps its view, keyed or made once, under the same parent, and the layout changes
its placement (classes on one tree: the composer's grid, `places`), never which subtree renders it. The composer's pill
did the opposite until 2026-12-10: attach and Send were rendered in the pill's row and again in the card's, so growing
removed them and faded new ones in at the bottom, a beat late (frames: `~/Pictures/koi-references/koi/composer-layout-2026-12-10/`).

## Progressive blur

Every blur that varies across a view is one `ProgressiveBlur` (`src/ui/progressive-blur.tsx`): full at an `edge`,
falling off to clear, with the ground it lies on (`tint`, the page's `background` wherever one lies today) eased in to
opaque at that edge. Still, it falls off over the whole view (the composer's band); given an animated `progress`, a
band of full blur trailed by its falloff sweeps in from the edge and covers the view evenly at 1 (the drawer's page,
the conversation under the panels page); without an edge, `progress` fades it in evenly (the drawer's content). What
each platform draws and pays:

- Apple's, Android 12's and the web's backdrop blurs take a mask: three backdrop blurs, each twice the last and scaled
  so the three stacked at the edge are the radius asked for (four stacked made the band's edge blurrier than the bar
  it meets), masked in one after another, and the tint's gradient. Swept, they lie in one view the falloff longer than
  the box, clipped to it, whose translation is bound to the value. Four views; three blurs of the box as its backdrop
  changes.
- Windows (whose backdrop blur takes no mask), Linux and Android before 12: one shader with the profile in its
  uniforms, the value among them, and the tint's view. It samples nothing where the strength is nothing (the band's
  clear part, a sweep not yet come); where it blurs, 121 taps a pixel. An even blur on Windows is its backdrop blur.
- A terminal's cells, no GPU, and an overlay where overlays read no backdrop (Windows' popup windows, nsh#5557): the
  tint alone, the same gradient.

The band behind the composer reaches the list end's gap above it, clear there, so a line goes soft before it passes
under the composer; it ended at the composer's top, so lines met it sharp and only its gutters showed the blur. Before
the shared primitive, the shader's band drew no tint where a GPU drew it (the fade sat under the shader's opaque
output), and its edge was fixed at the bottom. Over the window's own material (Mica, macOS's sidebar) no fill matches
the ground: a blur there takes `tint={false}`. Sticky headings have no fill at all (`headingGround`): clear at rest,
an even blur, no falloff, only while lines pass under them.

## Inventory

| Change | Motion | Cost | Reduced motion |
|---|---|---|---|
| Sidebar slides in (its button, Mod+B, the palette, the menu bar) | Glide on `structuralMove`, from the press's frame; its list is laid out in that commit. The bar's Show sidebar / New session leave at the start, under the arriving sidebar, and the title glides to its place with the frames. The conversation's text is set in its new lines from the first frame (nsh #5398) | One layout at the start | At once |
| Sidebar slides out; its edge snaps shut or open | Glide; its content keeps its width, clipped, until it settles, then leaves layout, focus and the accessibility tree (a hidden subtree still takes Tab on GTK) | As above | At once |
| Sidebar edge drag | Follows 1:1: a layout per pointer move, the scrub's own. Only the sidebar's frames read the width (shown, docked and every class are compared values), the edge takes no focus, and Storage is written on release. NSH's `ResizablePanelGroup` was measured and costs the core as much per move (`~/Pictures/koi-references/koi/sidebar-resize-2026-12-10/`) | Per move | Same |
| Panels: a group coming or going (a panel opened beside the conversation, Maximize / Restore, closing a group's last tab) | Glide | Frames only | At once |
| Sidebar folds, Show more / less, the search field opening | Glide: the lines below spring; folded or added lines go or show at once where they stand | Frames only | At once |
| Sidebar scroll: a workspace heading sticks (where a blur draws), the next pushes it off | Native: the platform pins sticky cells each scroll frame; no snap on any input (`# Sidebar`) | UI thread | Same |
| Sidebar reveals the opened session's line (Next session, palette) | `scrollToIndex` to the middle; at once from the keyboard | UI thread | At once |
| Archived ↔ Sessions | At once. It was a glide that moved no frame (the footer stays put) and laid the other list out under a running animation | — | — |
| Composer pill ↔ card (compact rooms) | One grid whose parts change places (`places` in `composer.tsx`): scoped `animateLayout` on its spring, gated as a glide, moves the text, attach and the end's controls (mic, Send or Stop) with the edge they stand on, and carries into the transcript it resizes. Attach and Send are the same views in both shapes, never a removal and an insertion | Frames only | At once |
| Composer's chips (model, mode, options) with the card | Come in at their places and fade in a `beat` after the height starts; go at once as it folds (a scoped layout animation animates no removal) | UI thread | At once |
| Send ↔ Stop, mic ↔ Send | Glyph swap: grows in from 60 % and clear over `quick` | UI thread | At once |
| Attachment added / removed | The thumb comes in from 90 % and clear over `state`; the composer's growth glides (at once from the keyboard) | UI thread | At once |
| Tray card arrives / leaves | Rises from behind the composer (a transform over `morph`, to its place in a deck); the stack settles on `structuralMove` where a glide would run (not while streaming, not from the keyboard); a card leaves at once (nsh has no exit motion outside a layout animation), and the deck closes over the gap on the same spring | UI thread | At once |
| Pending request advances | The next card moves forward from where it stood behind (lifted `deck.peek`, `deck.shrink` smaller, clear) onto `structural`; the one answered leaves at once, the edges and the stack settle with the tray; a first request arrives with its tray card's rise; at once under reduced motion, from the keyboard (`glides`, streaming allowed: a turn waits while it asks) | UI thread | At once |
| Tray deck fans / stacks | Frames on `structuralMove` (the tray's `animateLayout`), each card's lift and scale on `structural` from where it is (its motion), so a fan reverses mid-way; at once from the keyboard and while streaming | UI thread | At once |
| Toast | Slides in from its edge over `morph`, leaves over `state` shrinking to 95 %; the stack's springs are nsh's. Nothing counts down on screen; one timeout waits for the manager's next phase (its entry, timeout or exit ending), kept beside it since `ToastManager` reports no deadline | One timeout per phase change while a toast shows | At once |
| Popups (menus, popovers, Reveal) | `popupMotion`: from the trigger's corner, 96 % and clear | UI thread | At once |
| Segmented control's thumb | Shared element on `structuralMove`; none from the keyboard | UI thread | At once |
| Sessions drawer, the phone's panels page | Animated value; a release springs on `structural` with the finger's velocity, interrupted from where it is | UI thread | At once |
| Their blurs: the page under the drawer, the conversation under the panels page | `ProgressiveBlur` swept in by the same value: full at the edge the page comes from (the drawer's leading edge, the panels page's trailing one; mirrored right to left), falling off over 0.6 of the width toward the other, the whole profile moving across as the gesture goes and lying whole and even at its end. The drawer's tint of the page sweeps with it (to 72 %, 95 % with no blur); the panels page keeps its even scrim. A translation of the masked layers, or the shader's uniform, bound to the value; resting up, the panels page hides its blur. Under the sweep an even blur of the page (0.4 of the radius, whole in the first tenth of the way and kept) makes the page soft everywhere from the first frame, strongest at the leading edge and never clear at the trailing one; the drawer's content only fades in (an even blur that came in and went over it read as a flash before the sweep) | UI thread, no JS per frame | The blur fades in place, even, with the value: nothing sweeps |
| Streaming reply | Rows grow at once; the list follows the end with nsh's animated autoscroll | UI thread | No animation |
| Live labels: "Working for 12s", a running tool's or a thought's title, "Working…" | `Shimmer` (`src/ui/shimmer.tsx`): a band of the foreground's ink sweeps across the text (a `ShaderEffect` over the drawn text, on nsh's clock), never fainter than the text's own color; at most three at once. Plain text where shaders do not draw (a terminal, no GPU) and on Linux, whose GTK host draws a shader effect's text softer than its own | GPU, no JS per frame, no new typesetting | Plain text |
| Spinners | `spin` motion | UI thread | Still |
| Surfaces where a shader blurs (Linux, Android < 12) | No motion. An opaque kind (an in-flow card, a draft's composer) draws its tint alone: the blur under it sampled 121 points of a captured backdrop per pixel, every frame, for a fill that hid them | GPU | — |
| The band behind the docked composer | `ProgressiveBlur`, still: from a gap above the composer (the list end's, so the last line at rest stays sharp) down to the page's bottom edge, blur from clear to the bar's, and the page's `background` tinting in from two fifths of the way to opaque at the edge, so what scrolls under goes soft and then fades into the ground | GPU as the backdrop changes | — |
| The transcript's top edge (`src/conversation/top-edge.tsx`) | A band 28 pt tall under the pane's header (in the flow, blurring nothing, so no second layer), whose strength is the list's `scrollValue` through an interpolation (0 at the very top, whole from 24 pt of scroll): lines scrolled under it go soft and fade, at the top it is gone, and it settles there by itself. Where `blurs`: a `ProgressiveBlur` (`strength`, half the bar's radius) with the page's `background` eased in at the edge to 0.85, never opaque. Linux, Android < 12: the same fade alone. The ground is always the pane's opaque `background`, so the window's material (Mica, macOS's sidebar) is never under it; with the gradient background a flat fill would hide the accent's wash at the top as a band of another tone, so a blur takes no tint and where none draws the edge is skipped. No press is taken; none in a terminal. No reduced-transparency setting exists to follow (`material.tsx`) | UI thread, no JS per frame | Follows the scroll 1:1 (a direct manipulation, not an animation) |
| Fades: the progressive blur's tint and its layers' masks, the conversation's backdrop | Eased stops (`src/ui/gradient.ts`, smoothstep in eight steps): no line where a fade starts or ends | — | — |

# Sidebar

One virtualized `List` (`src/sidebar/rows.tsx` over `lines.ts`): machine → workspace → session flattened into keyed
lines, so only the lines near the viewport have cells, and only theirs register time labels. 500 sessions in 20
workspaces keep about 70 cells and 130 labels wherever the list is scrolled, where the old `Scroll` + `Each` mounted
every line and held 1,240 labels (`src/sidebar/scale.test.tsx`; numbers in
`~/Pictures/koi-references/koi/sidebar-list-2026-12-10/`). What a line remembers (folded, showing all) is data keyed by
its place, never a cell's signal; the Archived view is the same kind of list.

| Axis | Decision |
|---|---|
| Space | Workspace headings stick at the top of the list where a backdrop blur draws (`headingsStick`: macOS, Windows, iOS, Android 12+), in every room. A stuck heading has no fill: clear at rest, it blurs the lines passing under it (`headingGround`), as a fill near the sidebar's ground read as a hard band over every material. Where no blur draws (Linux), headings scroll with their lines. Only workspace headings stick: a machine's heading scrolls (one level of sticking, as the platforms' sectioned lists have). |
| Input: wheel, trackpad | No snap. The list moves as the wheel or the fingers say, as macOS source lists, Windows' navigation views and GTK sidebars do; a snap would fight a trackpad's momentum and a wheel's lines. The stuck heading is the boundary's cue. |
| Input: touch fling | No snap: iOS's sectioned lists have sticky headers and no snapping, Android's RecyclerView none either. Pull to refresh reconnects offline machines (a finger or pen, when there is a remote machine). Rows are the finger's target (44 / 48), headings and items alike. |
| Input: keyboard | Next / Previous session (and the palette, a notification) that open a session whose line is off screen scroll it to the middle of the list, clear of the stuck heading; at once from the keyboard and under reduced motion, animated otherwise. A line already in view does not move. Tab reaches the lines that have cells. |
| Platform class / OS | Same structure everywhere; only the stuck heading's ground differs, by what the window's material can draw (above: drawn again where a view can wear it, a blur where only the window can, the sidebar's color where there is none). Context menus, long-press sheets and drafts as before. |
| Input: hover | A pointer that hovers (a mouse, a trackpad, a pen over the glass) sees a heading's chevron and action and a session's Archive on the hovered line, Archive on the open one. Without a hover (a finger, a pen straight onto the glass) the headings' controls show at rest and Archive is in the long press's actions: the row keeps its title's room and nothing waits for a hover. |
| Settings, state | Reduced motion: the reveal scroll lands at once, folds and Show more land at once (`glide`). Searching shows every match and no Show more; folded workspaces open while searching. |

Three levels, after Rex's sidebar, each told apart by weight and height rather than by indent:

- **Machine** (named only among several, or unreachable): its device (a laptop for this one, a globe for one elsewhere;
  `kinds[…].device`), then its name in the strongest weight, on an item's height (`--nav-row`).
- **Workspace**: a small label (meta size, semibold, muted) on the dense `--row`, its full path in the hover's tooltip.
  It is what sticks, where a blur draws.
- **Session** (and a new conversation's draft): a navigation item, `--nav-row` tall (36 with a pointer, WinUI's
  NavigationViewItem; 30 compact; the touch target with a finger), led by its harness's mark (`HarnessIcon` over
  `harnessIcon`, the one source of harness marks; a draft leads with its pen) on a small rounded tile (`control-xs`,
  the hover's wash), a quiet version of Rex's icon tiles. Its state (a turn's spinner, an approval's or a failure's
  mark, unread's dot) and age trail the title, never on the mark, so a brand mark never hides a state and the state
  column stays where the eye looks for it. "Show N more" starts under the titles.

Hover follows Rex's: only items fill. An item's hover is a light wash (`--hover`), its selection a firmer one
(`--selected`, the OS's accent tint on macOS and Windows) with a thin ring of the sidebar's border, both the row's own
shape. Its trailing control (a session's Archive, Rex's close; a draft's Discard) shows on the hovered line and stays
on the open one; a session's floats over its age, which gives way, so at rest the title keeps the room and the state's
mark is never covered. A heading never fills: under the pointer it shows what it can do, its chevron at its end (shown at
rest only while folded) and its action (New session in the workspace, Add a workspace on the machine). A finger sees
the chevrons and actions at once and has the long press's sheet; nothing is hover-only.

Spacing is the token scale's and the input's, never the room's: the marks and the headings' labels share one edge
16 pt from the sidebar's (`list.inset` 8 + a row's padding 8; its own, so flush panes no longer pull the rows to the
window's edge), the titles follow an inline icon and the row's gap later. Lines are `--row-gap` apart (2 / 4), a
workspace is `--space-gap` (12) after the last line of the one above, a machine `--space-section` (24). Each gap is the
padding under a line in its own cell, so a stuck heading's ground reaches it and cells reused for lines of other kinds
keep the rhythm. Hover, press and the selected fill take the row's own shape, `--radius-control` (4 on Windows, as
WinUI's list backplates; 6 on Linux; theme.json's 8 on macOS and elsewhere), 8 pt in from the sidebar's edges, so the
fill keeps clear of the window's edge and its rounded corner. None of these numbers is an OS's: the insets and heights are
the input's tokens and the radius the OS's token, so they add up alike everywhere (`sidebar.test.tsx` measures the rows
and their reveal on macOS, Windows, Linux and the web with a pointer, iOS and Android with a finger). A row's floating
action sits at its logical end, so it mirrors in a right-to-left language.

Add a workspace has no button of its own in the sidebar's bar: with one machine it lives where a workspace is chosen
(the draft's workspace menu, "Add workspace…"), the File menu, the palette and the empty states; with several machines
each machine's heading carries it (folder.badge.plus, on hover or focus), because there the heading says which
machine. T3 Code and opencode keep it in a menu or a scope picker too, not in the bar.

# Settings

Settings lists its pages beside the page shown (its own window on the desktops; a page pushed over the shell
elsewhere), the list alone and each page pushed over it where the room is stacked (`src/settings/settings.tsx`). Rows
group the way the OS's own settings do (`conventions.settingsGroups`, `parts.tsx`).

**Search** (`search.tsx`) finds single settings, not only pages, as Windows' "Find a setting" and macOS's System
Settings do. Typing lists the matching rows in place of the list of pages, grouped by page in the list's order (the
page itself first where its name matches); a result opens its page, scrolls its row to the middle and gives it the
selection's own fill (`--selected`) for a moment, which fades out (at once under reduced motion). The search stays
until it is cleared, which gives the pages back; closing Settings clears it.

| Axis | Decision |
|---|---|
| OS: Windows | In the rail's bar, where Settings' title bar row is: "Find a setting". |
| OS: Linux | In the rail's bar, as GNOME Settings' sidebar header bar holds its search: "Search". |
| OS: macOS | Under the traffic lights, atop the sidebar, as System Settings: the bar above it stays empty for the window's controls. "Search". |
| Space: stacked (phones, a narrow window, a phone on its side) | Atop the list of pages, as iOS's and Android's Settings ("Search settings" on Android); a result pushes its page, and Back returns to the results. |
| Platform: the web | Settings has no window of its own, so no bar: atop the list of pages, beside the page where there is room. |
| Space: a rail of icons alone | A search button stands in for the field; asked for (the button, Mod+F) the rail widens to its names while the search is open. |
| Input: keyboard | Mod+F (Alt+F in a browser, which keeps Mod+F) focuses the field of the list shown. Down and Up walk from the field through the results and back; Return in the field opens the first result, on a result that result. Escape clears the field, then leaves it for the open page's row; Escape on a result clears the search and returns to the field. |
| Platform class | The field is `SearchField` everywhere and the results are the rail's own rows or the list's own links: no look of their own. In a bar the field takes its presses, its icon and edges too (`windowDrag: false`); the rest of the bar drags the window. The rail's section titles and result groups start on its rows' icons (the rows' own padding), in the OS's type roles. |

The index is the pages' rows. What is data already is read from it: each harness's options (`harness.options`), the
shortcuts Keyboard lists, the choices of a few rows ("dark" finds Theme). The rest is one line per row in `written`,
whose `when` is the page's own condition for showing that row, so a result never opens on a row that is not there.
`search.test.tsx` holds it to the pages: every literal row label and section title in them is listed (or named as not
a setting, an empty state), and every label listed is in them, so a row added, renamed or removed fails the test until
the index follows. A row finds itself by its label on its page (`OnPage`, `target` in `parts.tsx`): it scrolls and lights
once it is both shown and asked for, so a pushed page that shows a turn later still lands.

# Icons

One meaning, one mark (`src/ui/icon.ts`); a label and tooltip that say the same thing. Checked against each OS's own:
SF Symbols' `square.and.pencil` (Mail, Messages, Notes) for compose and `plus` for adding to a list; Material's
edit-square / `edit` FAB for compose and `add` for adding; Fluent's Compose and Add. ChatGPT, T3 Code (`SquarePen`,
"New thread") and opencode (`edit`, "New session") compose with a pen on a square too.

| Mark | Means | Where | Never |
|---|---|---|---|
| Compose (`newChat`, square.and.pencil) | A new session | Sidebar's bar "New session", the bar when the sidebar is hidden, the stacked header, a workspace heading's "New session in X", File menu, palette, session menus | A plus; anything but a session |
| Plus (`add`) | Add an item to the collection it ends or names | "New tab" after a rail's tabs, "New panel" on the phone's panels page, the composer's "Attach files" (adds to the prompt), "Add a machine…" | A new session; beside a title with no collection (a lone conversation's bar opens panels with the grid instead) |
| Folder with a plus (`addFolder`) | Add a workspace | A machine's heading (several machines), the draft's workspace menu, File menu, palette, empty states | |
| Grid (`panels`) | The panel launcher | "Open a panel" beside the conversation alone in its group (was a plus: it read as a new chat) | |
| Pencil (`edit`) | Edit what is there; a draft waits unsent | Edit a queued prompt, the draft mark, a draft's "Open draft" | Compose |
| Chevron | Disclose, fold | Headings, Show more is a quiet text line | Plus for "show more" (T3 Code's rule too) |

In a terminal's cells compose is `✎` and add `+`.

# Transcript rows

Every step of a turn is one row (`src/conversation/row.tsx`): a call, a thought, the plan, a group of steps, an agent,
a reply's agents. The same thing looks and behaves the same whatever surrounds it.

- **One line.** A fixed icon slot, the title (the code face for a command), one quiet status, what it changed (`+12 −3`,
  a side with none left out), the chevron. Height is the scale's `row` (a pointer's dense 28, a finger's target).
- **One disclosure.** A press anywhere on the row opens it in place, the chevron after the title says so, `expanded`
  tells a screen reader; what opens is built the first time. A call's detail sits under its title; a group of steps and
  an agent's steps hang on a hairline down the middle of the icon slot, their icons where the parent's title starts
  (both read from `icon-sm` and the row's gap). Nesting stops indenting at three levels.
- **One status vocabulary.** Running: the icon slot spins and the title shimmers, no word. Done: nothing, or news (time
  taken, an exit code). A word only when something is not as expected: Needs approval, Blocked, Queued, Unreachable
  (warn); Failed (destructive, the icon too); Denied, Canceled, Stopped (muted). A group that is open lets its running
  row spin, not itself. The turn's own line ("Working for 12s") is the one place that says the turn works.
- **One place for time and counts.** In the status, after the title, in tabular figures: a thought's seconds, an
  agent's time and machine ("on studio · 2m 10s", on the reply's own row), a group of agents' tally ("1 failed, 2 done ·
  1m 30s").
- **Content is the affordance.** A file's path in its row opens the file in the panels (a link: underline on hover, a
  focus ring, "Open src/a.ts in panel"); the plan row opens the plan panel; an agent's row opens its panel; the footer's "3 files changed" opens the changes. No Open / View diff buttons beside content: the
  row's menu (right click, long press, the keyboard's menu key) has Open in panel, View diff, Copy path. Not in a
  terminal (`opensPanels`), whose cells keep the thread whole and whose rows open in place.
- **Links in a reply.** A file's link opens the file in the panels. A web page's (a dev server's too) opens where
  Settings' "Open web links in" says: Koi's browser panel by default, or the system's browser. Cmd+Shift-click
  (Ctrl+Shift-click off Apple platforms) opens it in the other; the panel's own Open in browser hands its page over. A
  mirror opens its host's `localhost` at the host's address either way. Mail and every other scheme open in their app;
  a terminal, which has no browser panel, sends every page to the system. A link's right-click menu stays the text
  view's (Open, Copy link): an item of the app's would show over all the text, not only its links.
- **Long prompts fold.** A user message taller (measured) than ten lines of prose plus a line and a half folds to ten
  under a fade into its own fill (`secondary`, eased stops), so a long paste does not take over the thread. A pointer
  gets "Show more" as the fade itself (a button, focusable, words above it stay selectable) and "Show less" once open;
  a finger or pen presses anywhere on the folded bubble. It opens with `glide()` (at once under reduced motion or from
  the keyboard); open or folded is the session's choice by message id (`disclosure`), kept in memory. The text is whole
  under the fold, so copying gets all of it.
- **Who sent a prompt.** A prompt another agent sent (a delegated task's first prompt, a follow-up) shows its sender in
  a compact line above its bubble, right-aligned with it (`sender.tsx`): the sender harness's mark and its session's
  title, one ghost chip button ("From <title>, open it"), which opens that session as a `koi://session` link does. The
  title is read live from the sender's machine, so a rename shows; a removed session says "Removed session", a machine
  that is away or not paired here "Another agent", and both stay pressable. The origin is the user message's
  `metadata.origin` (host id, session, harness, model), persisted and mirrored with it; a prompt without one is the
  user's, and its bubble is as ever. A steer or queued prompt does not carry it yet.
- **Nothing only on hover.** No hover cards: what a title cuts short (a long command) is the first thing its row opens
  to, four lines of it; a command's output and a diff scroll inside their own bounded frames (`max-h-60`, 320).
- **Agents.** An agent is drawn as who runs it: a circle with its harness's mark (`HarnessIcon`), in the icon slot.
  Several are a stack of those circles (`agent-stack.tsx`), each over the one before by about a third with a ring in
  the background colour, and a "+N" circle past three. The mark is never the status: that stays in words beside it,
  and only a failure (destructive) or a wait on the user (warn) tints a mark. A running agent keeps its circle; its title
  shimmers and its time counts. One agent is its own row; several sit under one row that counts them, opening to a row
  for each agent the main agent started ("8 under it" for what those started). An agent's row opens its own panel on a
  press (its task, steps, report and the agents it started, as the same rows); the history never shows an agent's steps
  inline, and there is no Open in panel beside the row. Time is the reply's row's alone: the rows inside a group say
  their status and place, not a time. A terminal, which has no panels, opens an agent's row in place instead. A
  delegated agent's ask shows under the row, never behind it.
- **Agent panels.** Two header lines: the circle, the title and Open parent on one, how it stands on the next (status,
  kind, model, steps, time, tokens; a delegated task's machine). The task it was asked follows as plain words, three
  lines and a press for the rest, and not at all when it only repeats the title.
- **Failure.** A failed call says Failed and its error under it; it opens to nothing (what it tried changed nothing).

| Change | Motion | Reduced motion |
|---|---|---|
| A row opens or closes | `Collapsible` reveal (nsh's), at once from the keyboard (`reveals()`) | At once |
| A step starts or ends running | Spinner in the icon slot, `Shimmer` on the title (plain text on Linux and in a terminal) | Still spinner, plain text |
| Hover / press on a row or a link | `states.ts`'s wash and fill; a link's ink and underline at once | Same |

# Switching sessions

A switch paints at once whatever the size of the store, on every input and platform class; keyed to the space (the shape
of the screen), never the device.

- **The form follows the session's row, not its page.** A session whose row says `hasMessages` is drawn as a transcript
  (the composer docked at the bottom, an empty list over it) from the first frame, while its newest page is read. The
  new-session form (the composer in the middle, "What should we work on?") is only for a session with no messages.
  No spinner: the list is quiet until the page arrives (a read is a few milliseconds, a mirror's a round trip).
- **Budgets follow the source, not the device** (`lib/budgets.ts`). Data from this machine's store is milliseconds a page;
  data over the wire (a paired machine, SSH, a relay) pays a round trip and bytes, so it gets the smaller budgets. A phone
  gets them because its every host is remote, not because it is a phone. A terminal's cells open groups as the wire does.
- **Warm, bounded.** A host keeps the last six chats a view left loaded (`createSessions` `warm`), a mirror its last two
  (the wire's budget); past the bound the least recently left goes. A chat that is viewed, running or has background
  work is never unloaded. Showing a warm one again reads nothing from the store (a mirror asks the host once to catch up).
- **Intent prefetches the newest page only.** A pointer resting 80 ms on a sidebar row, the keyboard focus reaching it,
  the highlight resting on a palette session, and the sessions before and after the one shown (Mod+Shift+[ and ])
  once it has rested 120 ms. A session with no messages, an archived one, a gone one: nothing.
- **A mirror's first page is bounded in bytes** (about 160 KB, never fewer than the last two messages), the pages before it
  follow by `history` as the transcript fills.

- **Cost follows what is asked for.** "Expand tool groups" opens a group by default only up to 8 steps (4 for a session over
  the wire or in a terminal); a longer one is its one summary row until opened, so a turn of fifteen calls and a tree of agents costs a
  row. The prompt tracker mounts 60 ms after the rows. Parked browser pages are kept for the last 3 other conversations
  (1 for a session over the wire or in a terminal); a panel is data, its page is built again on return. The window is filled with older
  pages only while the viewport's start lies inside it (measured), never by message count.

| Change | Motion | Reduced motion |
|---|---|---|
| A session's page arrives into its docked transcript | None: rows appear at the end, as streamed ones do | Same |
| A session with no messages becomes one with | The composer moves from the middle to the bottom with the app's glide (unchanged) | At once |

# Time labels

Every time the app shows (a row's age, a time of day, "Working for 12s", an agent's or a thought's span, the stale
cache's "expired 3 minutes ago") is one primitive, `src/ui/time.ts`: a pure text of a moment and now, in a style that
knows when its text next changes.

| Style | Text | Changes at |
|---|---|---|
| Age (`age`, `ago` with Times "relative") | now, 5m, 3h, 2d, 3w; the date from four weeks | the moment plus each whole unit; the date at the new year |
| Time of day (`clockTime`, Times "absolute") | 3:12 PM today, else Mar 4 (with the year when not this one) | the next local midnight (DST-safe), then the new year |
| Span (`duration` with `runningSince`) | 12s, 3m 5s, 1h 4m | each whole second from its start; each minute past an hour |
| Long age (`longAge`) | 12 seconds ago, 3 minutes ago, yesterday | each whole unit |

- **Exact, not polled.** A label read in a binding registers its next moment with one scheduler, a min-heap with a
  single timeout for the earliest: "4m" turns "5m" at 5:00 after its moment, not up to a minute late, and only the
  labels due then run again. The text binding is the only thing that reruns; nothing commits between two changes.
- **Only while shown.** A label's registration lives with its binding: a row out of a `List`'s window (it has no cell
  then), a closed panel, have none. A subtree laid out but hidden says so with `TimesShown` (the sidebar slid shut, the stacked
  drawer in), and its labels wait. In the background no timeout is armed; back in front, and after a sleep, every label
  reads the time at once. Visible without the focus (`inactive`) still counts: the window is seen.
- **Settings → Times.** "off" reads no clock: no registration, no timer. Spans (a turn's, an agent's) are not times of
  day and show whatever Times says.
- **Localized.** Every text comes from cached `Intl` formatters for `locale()`: narrow `NumberFormat` units joined by
  `ListFormat` for spans (QuickJS has no `Intl.DurationFormat`), `RelativeTimeFormat` for "now" and long ages.
- **No other clocks.** A time-driven label never runs its own `setInterval`. Work that is not a label keeps its own
  timer: the toast's phases, the host's hourly auto-archive rule (host-side, must run unseen and in the background).


# Prompt tracker

A way to see where you are in a long session and get to any prompt of it (`src/conversation/turn-rail.tsx`,
`turn-scrubber.tsx`, `prompt-index.ts`; T3 Code's timeline minimap is the reference). It lists every prompt of the
session, not the pages held: the store's prompt index (`Host.promptIndex`, one query that reads no transcript page, once
a session opens and only where the store has prompts before the chat's) joined with the prompts drawn, so a new prompt, an
older page or a truncation changes it with no second read. Settings → Conversation → Prompt tracker turns it off (on by
default, `promptTracker`). Autonomous (wake) turns are not prompts and are not listed.

| Decision axis | Form |
|---|---|
| Input: a pointer has hovered (any OS, any room) | Ticks on the leading edge: one per prompt, sharing a tick when they outnumber the rail's height (a tick is least 6 pt); the pointer's height inside a shared tick picks the exact prompt. The prompt being read is longest and brightest, those on screen are lit, a fisheye around the hovered tick. Hover (a tooltip): the words, "n of N · age" (Settings → Times off drops the age). Press jumps, wheel steps (a notch one prompt, a touchpad per 48 pt), Mod+Alt+Up / Down step from anywhere. Tab reaches the ticks; Enter and Space jump |
| Input: a finger or pen that has not hovered | A thumb on the trailing edge, as iOS's scroll indicator and Android's fast scroller are. It fades in while the reading moves and a moment after (1.6 s), and takes touches only while it shows; a vertical drag on it scrubs the whole session proportionally, a preview card follows beside it (words, "n of N · age"), a haptic tick marks each prompt crossed, lifting jumps. A drag that goes sideways first is not the thumb's: the drawer's and the panels page's swipes still take it. Clear of the screen's edge (Android's back gesture). A screen reader gets an adjustable "Prompts" with next / previous actions |
| Input: keyboard | The same steps (Mod+Alt+Up / Down) in both forms |
| Platform class: terminal cells | None |
| Settings: Prompt tracker off | None, either form |
| State: the target's page is not held | The jump reads the pages back to it (`transcript.reach`: one page at a time, each after the last, since the list is one unbroken run of messages), then goes to it at once. The tracker shows the target as current meanwhile. Nothing before it is read |

| Change | Motion | Cost | Reduced motion |
|---|---|---|---|
| Rail: a tick gets current / lit / hovered | Width and colour class change at once, as a scrub wants; the rail's opacity fades 50 % to 100 % on hover over `quick` | One binding per tick (O(visible ticks), never the transcript) | Opacity at once |
| Rail: a press on a near prompt | The list glides there; a step by key or wheel, and every jump that read a page, lands at once | UI thread | At once |
| Scrubber: the thumb moves with the reading | Springs on `structural` to the prompt's share of the track; at once the first time | UI thread | At once |
| Scrubber: shows and hides | Fades in over `quick`, out over `state` after 1.6 s | UI thread | At once |
| Scrubber: dragged | The thumb and the preview follow the finger 1:1 (`pan` bound to an animated value, the card's place derived from it and held inside the track). The preview grows from the thumb's side (92 % and clear) and the thumb widens, on `structural`. JS hears only `onTouchMove` (arithmetic and a write when the prompt changes, nothing laid out; nsh-upstream.md, "Pans and animated values give the UI thread no per-move or crossing callback") | UI thread, JS per touch event for the index only | At once |
| Scrubber: lifted | The thumb stays where the finger left it, then springs to where the jump lands | UI thread | At once |
