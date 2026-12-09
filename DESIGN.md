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
palette, Return on a focused button), and nothing glides while a conversation streams (`streaming`), since a layout
animation covers every frame of its commit and would spring the growing rows.

## How a glide moves, and the text in it

`glide` is `LayoutAnimation.configureNext`: nsh lays the new state out once and springs each frame from where it was to
where it goes; text is set in its new lines from the first frame and never again on the way. A pane that widens shows
its longer lines as its edge reveals them, which reads smooth. One that narrowed showed its shorter lines at once, with
an empty strip at its side and its paragraphs' last lines cut off until the frames caught up: the sidebar's choppy
expand, and the same in every glide that narrows a pane (a group restored from Maximize, the sidebar's edge snapping
open). Each glide now holds until its layout animation ends (`holding()`), and each dock island's content is a
`Steady` (`src/ui/steady.tsx`): through a glide it keeps at least the width it had, clipped by its closing island, and
takes the island's width once, as the glide settles: one layout under a still frame. A pane that widens takes its new
width at once, as before. Frames: `~/Pictures/koi-references/koi/motion-2026-12-10/` (before / after, slowed).

## Inventory

| Change | Motion | Cost | Reduced motion |
|---|---|---|---|
| Sidebar slides in (its button) | Glide on `structuralMove`, islands held (`Steady`). Its list is laid out two frames before the slide, unseen in the closed frame, so the slide's first frames carry no list layout. The bar's Show sidebar / New session leave at the start, under the arriving sidebar, and the title glides to its place with the frames | One layout ahead, one at the start, one as it settles | At once |
| Sidebar slides out; its edge snaps shut or open | Glide; its content keeps its width, clipped, until it settles, then leaves layout, focus and the accessibility tree (a hidden subtree still takes Tab on GTK) | As above | At once |
| Sidebar by Mod+B, the palette, the menu bar | At once | — | — |
| Sidebar edge drag | Follows 1:1: a layout per pointer move, the scrub's own | Per move | Same |
| Dock: Maximize / Restore, closing a group's last tab | Glide; islands held while they narrow | Frames only | At once |
| Dock's compact drawer and sheet | nsh's own slide | UI thread | nsh's |
| Sidebar folds, Show more / less, the search field opening | Glide: the lines below spring; folded or added lines go or show at once where they stand | Frames only | At once |
| Archived ↔ Sessions | At once. It was a glide that moved no frame (the footer stays put) and laid the other list out under a running animation | — | — |
| Composer pill ↔ card (compact rooms) | Scoped `animateLayout` on its spring, gated as a glide: it carries into the transcript it resizes | Frames only | At once |
| Composer's controls arriving with the card | Fade in a `beat` after the height starts | UI thread | At once |
| Send ↔ Stop, mic ↔ Send | Glyph swap: grows in from 60 % and clear over `quick` | UI thread | At once |
| Attachment added / removed | The thumb comes in from 90 % and clear over `state`; the composer's growth glides (at once from the keyboard) | UI thread | At once |
| Tray card arrives / leaves | Rises from behind the composer (a transform over `morph`, to its place in a deck); the stack settles on `structuralMove` where a glide would run (not while streaming, not from the keyboard); a card leaves at once (nsh has no exit motion outside a layout animation), and the deck closes over the gap on the same spring | UI thread | At once |
| Tray deck fans / stacks | Frames on `structuralMove` (the tray's `animateLayout`), each card's lift and scale on `structural` from where it is (its motion), so a fan reverses mid-way; at once from the keyboard and while streaming | UI thread | At once |
| Toast | Slides in from its edge over `morph`, leaves over `state` shrinking to 95 %; the stack's springs are nsh's. A 50 ms JS tick advances its timeouts while one shows (`ToastManager` gives no deadline to wait for) | 20 Hz timer while a toast shows | At once |
| Popups (menus, popovers, Reveal) | `popupMotion`: from the trigger's corner, 96 % and clear | UI thread | At once |
| Segmented control's thumb | Shared element on `structuralMove`; none from the keyboard | UI thread | At once |
| Sessions drawer, the phone's panels page | Animated value; a release springs on `structural` with the finger's velocity, interrupted from where it is | UI thread | At once |
| Streaming reply | Rows grow at once; the list follows the end with nsh's animated autoscroll | UI thread | No animation |
| Live labels: "Working for 12s", a running tool's or a thought's title, "Working…" | `Shimmer` (`src/ui/shimmer.tsx`): a band of the foreground's ink sweeps across the text (a `ShaderEffect` over the drawn text, on nsh's clock), never fainter than the text's own color; at most three at once. Plain text where shaders do not draw (a terminal, no GPU) and on Linux, whose GTK host draws a shader effect's text softer than its own | GPU, no JS per frame, no new typesetting | Plain text |
| Spinners | `spin` motion | UI thread | Still |
| Surfaces where a shader blurs (Linux, Android < 12) | No motion. An opaque kind (an in-flow card, a draft's composer) draws its tint alone: the blur under it sampled 121 points of a captured backdrop per pixel, every frame, for a fill that hid them | GPU | — |
| Fades: the band behind the docked composer, its blur layers' masks, the conversation's backdrop | Eased stops (`src/ui/gradient.ts`, smoothstep in eight steps): no line where a fade starts or ends | — | — |
