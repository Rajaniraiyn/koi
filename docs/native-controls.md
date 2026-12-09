# Native controls

Koi shows a control the OS draws itself wherever that control is the OS's own and Koi can host it well, and its own
`nsh/base` control everywhere else. This page is the design: the primitives, which widget each OS gets, how they are
themed, and why some OSes keep Koi's own. The code is the vendored nshm `ext/nsh-system-controls` (meant to go upstream
to `longbridge/nsh-system-controls`) and the OS table `src/lib/traits.ts` (`conventions.systemControls`).

## The primitives

One Koi API per control, whatever draws it: `ToggleSwitch` (src/ui/switch.tsx), `Segmented` (src/ui/segmented.tsx), and
the ones listed under [Proposals](#proposals). The crate's controls take their `nsh/base` counterpart's props and events
(`Switch`: `checked`, `disabled`, `accessibilityLabel`, `onChange({ checked })`; `SegmentedControl`: `Select`'s `items`
of `{ value, title }`, `value`, `disabled`, `accessibilityLabel`, `onChange({ value })`), so each Koi primitive hands the
same props to whichever it shows. Each:

- **Maps to the best real widget per OS**, never a drawing of one. Where no OS widget is good enough, it is `nsh/base`'s
  control in Koi's theme, which is a real control too (focus, keyboard, screen readers), not a costume.
- **Is not lowest-common-denominator.** Each OS's widget gets its full behavior (UIKit's Liquid Glass and haptics,
  AppKit's Full Keyboard Access). A prop an OS cannot honour is dropped there, not emulated:
  AppKit's `NSSwitch` takes no color, so on macOS the switch wears the user's accent color, as every Mac switch does.
- **Is themed from NSH's tokens where the OS lets an app theme it**: the theme's `primary` as the switch's on tint on
  iOS. UIKit and AppKit follow the window's appearance, which NSH sets. Contrast is the OS's (Increase
  Contrast, high contrast themes) on its own widgets.
- **Is reactive without re-mounting.** The element is NSH's `native()` with one prop per value; a signal that changes
  sends that one prop (`checked`, `selected`, `items`, `colors`), and the widget changes in place; a new theme or
  appearance sends the switch's `colors` alone. The user's change comes back as one event (`onChange`). The app owns
  the value: a value it keeps moves the widget back (a `checked` command, sent only then). The crate's headless test
  (`ext/nsh-system-controls/tests/headless.rs`) counts what each change sends.
- **Costs nothing per frame.** Widgets are event driven: no polling, no animation frames of Koi's, no layout reads. The
  widget reports its own size once, and again only when its content changes it.
- **Is picked on the OS axis only** (`conventions.systemControls`), never by device: a phone running a desktop session
  keeps the phone's OS controls, a terminal on any OS draws cells (the crate renders nothing there either).

## Per-OS mapping

Status: **shipped** (Koi uses it), **proposal** (not built), **base** (`nsh/base`'s control, on purpose). The upstream
crate's date and time picker was dropped from Koi's copy: Koi has no screen for one, and it was most of the crate's code.

| Primitive | iOS | macOS | Android | Windows | Linux | Web, terminal |
|---|---|---|---|---|---|---|
| Switch | `UISwitch` (shipped) | `NSSwitch` (shipped) | base, drawn to Material 3 Expressive's specs (shipped) | base | base | base |
| Segmented | `UISegmentedControl` (shipped) | `NSSegmentedControl`, select-one (shipped) | base (Material's button toggle group needs the Material Components library) | base | base | base |
| Date and time | `UIDatePicker`, compact (proposal) | `NSDatePicker`, text field and stepper with the calendar overlay (proposal) | the framework's date and time dialogs (proposal) | base | base | base |
| Activity spinner | `UIActivityIndicatorView` (proposal) | `NSProgressIndicator`, spinning (proposal) | indeterminate `ProgressBar` (proposal) | base | base | base |
| Pop-up choice | the system's menu (Koi's `picker: "system"`) | `NSPopUpButton` (proposal) | base | base | base | base |
| Search field | `UISearchTextField` (proposal) | `NSSearchField` (proposal) | base | base | base | base |
| Slider | `UISlider` (proposal) | `NSSlider` (proposal) | Material slider (proposal) | base | base | base |

The macOS backend is type-checked (`cargo check` and `cargo clippy --target aarch64-apple-darwin`) but has not run on a
Mac: run Settings on macOS before relying on it, and see [Verifying](#verifying).

## Why Android draws Material 3's switch

The framework's `android.widget.Switch` (and `SwitchCompat`) is the pre-Material 3 switch: a thin track under a
round thumb that overhangs it. Material 3's (`MaterialSwitch`) and Material 3 Expressive's live in the Material
Components library, a Java and resources dependency NSH's Android host does not carry, for one widget. Koi draws
`nsh/base`'s `Switch` to Material 3 Expressive's specs instead (`conventions.drawnControls`, src/ui/switch.tsx): a
52×32 track, outlined while off; a handle that is 16dp off, 24dp with a check on and 28dp while held, moved and grown on
Material's fast spatial spring (`motion.ts` `expressiveSpring`, none under reduced motion); `primary` from the system's
Material You accent (`koi-appearance`), so it matches the OS's own switches. It keeps `nsh/base`'s focus, keyboard and
TalkBack switch role.

## Why Windows keeps nsh/base

**Win32** has no switch and no segmented control. It has a date picker (comctl32's `SysDateTimePick32`), but NSH's
hosts carry no common-controls v6 manifest, so it draws its classic pre-XP look; it has no dark appearance; and a
child window sits above everything NSH draws (NSH's "airspace" limit, native-components.md "Registering on Windows"),
so a menu, popover or toast over it is covered.

**WinUI 3** (`ToggleSwitch`, `CalendarDatePicker`, `ProgressRing`, `AutoSuggestBox`) was evaluated, including
Microsoft's code-only route, `windows-reactor` (microsoft/windows-rs `crates/libs/reactor`, introduced in issue #4483):

- `windows-reactor` is an application framework, not an embeddable host. It bootstraps the Windows App SDK and runs its
  own `Application::Start` loop (`src/native/app/mod.rs`); it has no API to host a control inside another app's window.
  NSH owns Koi's window and message loop.
- Hosting WinUI 3 in a foreign window means a XAML island (`DesktopWindowXamlSource`, Windows App SDK 1.4+), which
  needs the Windows App SDK runtime at run time. `windows-reactor` requires the `Microsoft.WindowsAppRuntime.2` framework
  package, at least 2.6.4, and shows an install prompt when it is missing (`src/native/bootstrap.rs`). An unpackaged
  app like Koi then depends on a separately installed runtime, or ships the runtime's DLLs with it (self-contained).
- An island is a child window, so it has the same airspace problem as the Win32 picker: NSH content drawn over a
  switch (menus, popovers, sheets, toasts) would be covered. NSH's other hosting path, a composition visual stacked with
  its drawing (`NativeComponent::visual`), takes a system `IDCompositionVisual2`; WinUI 3 draws with the Windows App
  SDK's own compositor (`Microsoft.UI.Composition`), whose visuals cannot join that tree.
- Keyboard and focus: an island needs the host's message loop to give it keys first (`ContentPreTranslateMessage`)
  and to move focus in and out of it (`TakeFocusRequested`, `NavigateFocus`). NSH 0.9's Windows `NativeComponent` has
  no focus or message hook, and NSH filters keys in its own `GetMessage` hook (`window.rs`, `WM_NSH_KEYDOWN`), so Tab
  could not move into or out of the switch.
- Cost: one island (one XAML root and child window) per switch, as the switches are scattered through NSH's layout; windows-rs's
  own measurement of a whole `windows-reactor` gallery app is 109.5 MB working set and 160 ms to the
  first window (the May 2026 Rust for Windows newsletter), against nothing for `nsh/base`'s Direct2D switch.
- Accessibility: UI Automation would see the island as a child window's provider beside NSH's own UIA tree, outside
  NSH's reading order. Not measured, since the points above already rule the route out.

So Windows keeps `nsh/base`, drawn by NSH with Direct2D in Koi's Fluent-leaning tokens. The way to real WinUI controls
is NSH itself hosting WinUI (an island NSH owns, with focus and airspace solved once), logged in the NSH ledger.

## Why Linux keeps nsh/base

Linux has no one OS control set: GTK on GNOME, Qt on KDE, either or neither on Hyprland, Sway or Omarchy. GTK's widgets
(`GtkSwitch`, linked `GtkToggleButton`s, `GtkCalendar`) are real and NSH's Linux backend can host them, but they wear the
GTK theme (Adwaita, GNOME's look, by default) rather than Koi's colors, on every desktop.
NSH itself restyles GTK's menus with the app's tokens for the same reason (`nsh-platform-linux` `menu_style.rs`). Koi's
Linux is one neutral baseline, so it keeps `nsh/base`, which already has the switch, radio group and date picker roles
for AT-SPI.

## Proposals

In order of value to Koi; none is built yet. The date and time picker waits for a screen that needs one (scheduled
prompts, say): upstream 0.2.0 has iOS and Android backends, and it would come back with `nsh/base`'s `DatePicker` props.

1. **Activity spinner** (`NSProgressIndicator` spinning, `UIActivityIndicatorView`, Android's indeterminate
   `ProgressBar`). Koi's `Spinner` (src/ui/spinner.tsx) turns an icon; a Mac's apps all use the system's spinner. Used in
   about a dozen places, sidebar rows included, so it needs a check that hosted views in recycled list rows stay cheap.
2. **Pop-up choice on macOS** (`NSPopUpButton`) for Settings' `MenuRow` (src/settings/parts.tsx), as System Settings'
   own pop-ups. `SegmentedControl` already takes `Select`'s props, so it would share them and its platform code.
3. **Slider** (`NSSlider`, `UISlider`, Material's) for Settings' and the model picker's `Slider`s; ticks and the value
   label have to map onto each OS's.
4. **Search field** (`NSSearchField`, `UISearchTextField`) for src/ui/input.tsx `SearchField`. Lowest value: Koi's search
   fields drive lists by the keyboard (arrows, Enter, Escape), which a hosted field would have to forward.

## Verifying

- Rust: `cargo check` and `cargo test` of the crate on Linux; `cargo clippy --target
  aarch64-apple-darwin` and `cargo check --target aarch64-apple-ios` type-check the Apple backends without an Apple SDK
  (a stub C compiler stands in for `nsh-platform-apple`'s one C file; nothing links).
- Headless tests draw no native component, so a test that presses a switch or a segment opens Windows or Linux, where
  Koi's own controls are pressable; src/ui/system-controls.test.tsx checks which OS draws which.
- On a device: Settings › General and Appearance on macOS (switches, segmented controls, keyboard with Full Keyboard
  Access, VoiceOver), and a switch on Android (Material 3's, in the system accent, light and dark, TalkBack).
