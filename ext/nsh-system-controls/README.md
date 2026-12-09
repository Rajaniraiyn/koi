# nsh-system-controls

The system's own switch and segmented control for [Native Shell (NSH)](https://github.com/longbridge/nsh) apps, as an [nshm](https://longbridge.github.io/nsh/docs/nshm).

Each control is the platform's own: UIKit's on iOS, AppKit's on macOS, with the system's look, motion, haptics and screen reader support. Each takes the props and events of its `nsh/base` counterpart, so a screen shows one or the other with the same props:

| Control | Same props as | iOS | macOS | Android | Windows, Linux, web, terminals |
|---|---|---|---|---|---|
| `Switch` | `nsh/base`'s `Switch` | `UISwitch` (Liquid Glass on iOS 26 and later) | `NSSwitch` | The framework's switch drawn as Material 3's | - |
| `SegmentedControl` | `nsh/base`'s `Select` | `UISegmentedControl` (Liquid Glass on iOS 26 and later) | `NSSegmentedControl` | - | - |

Where a platform has no such control (`-`), the element takes no room and shows nothing: show `nsh/base`'s there. Android's switch is the framework's `Switch` (its touch, motion and TalkBack) with Material 3's track and thumb drawn over it, from `android/nsh-system-controls.jar`; Android has no segmented control, as Material 3's segmented button lives in the Material Components library, a Java dependency for one widget. Win32 has no switch or segmented control, and WinUI's need the Windows App SDK runtime and a XAML island, whose window covers anything NSH draws over it and whose keyboard focus NSH's message loop does not route. GTK's widgets wear the GTK theme, GNOME's look on every desktop, where `nsh/base`'s wear your app's.

## Install

```sh
nsh add nsh-system-controls
```

It needs NSH 0.9. There is nothing to set up in `nsh.json`: the app that `nsh` builds registers the controls.

## Use from TSX

Pick the control by platform; the props and `onChange` are the same either way.

```tsx
import { platform, signal, View } from "nsh";
import { RadioGroup, Radio, Switch as BaseSwitch } from "nsh/base";
import { SegmentedControl, Switch } from "nsh-system-controls";

const apple = platform.os === "ios" || platform.os === "macos";

export function Settings() {
  const wifi = signal(true);
  const theme = signal("light");
  const items = [
    { value: "light", title: "Light", icon: "sun.max" },
    { value: "dark", title: "Dark", icon: "moon" },
  ];
  const switchProps = () => ({ accessibilityLabel: "Wi-Fi", checked: wifi(), onChange: ({ checked }: { checked: boolean }) => wifi.set(checked) });

  return (
    <View class="gap-4 p-4">
      {apple ? <Switch {...switchProps()} /> : <BaseSwitch {...switchProps()} trackClass="..." thumbClass="..." />}
      {apple ? (
        <SegmentedControl accessibilityLabel="Theme" items={items} value={theme()} onChange={({ value }) => theme.set(value)} />
      ) : (
        <RadioGroup accessibilityLabel="Theme" axis="horizontal">{/* ... */}</RadioGroup>
      )}
    </View>
  );
}
```

## Use from Rust

```rust
use nsh_core::prelude::*;
use nsh_system_controls::{SegmentedControlItem, segmented_control, switch};

#[component]
pub fn Settings() -> impl IntoElement {
    let wifi = signal(true);
    let theme = signal(SharedString::from("light"));
    view()
        .child(
            switch()
                .accessibility_label("Wi-Fi")
                .checked(move || wifi.get())
                .on_change(move |checked: &bool| wifi.set(*checked)),
        )
        .child(
            segmented_control()
                .accessibility_label("Theme")
                .items(vec![
                    SegmentedControlItem::new("light", "Light").icon("sun.max"),
                    SegmentedControlItem::new("dark", "Dark").icon("moon"),
                ])
                .value(move || Some(theme.get()))
                .on_change(move |value: &SharedString| theme.set(value.clone())),
        )
}
```

## Switch

Turns one setting on or off. iOS and macOS.

| Prop | Rust | Type | Default | Description |
|---|---|---|---|---|
| `checked` | `.checked(..)` | `boolean` | `false` | On or off. |
| `disabled` | `.disabled(..)` | `boolean` | `false` | It cannot be flipped: the system dims it. |
| `accessibilityLabel` | `.accessibility_label(..)` | `string` | none | What screen readers say with its state: the setting it turns on. |
| `onChange` | `.on_change(\|checked: &bool\| ..)` | `({ checked }) => void` | | The user flipped the switch: the value it asks for. The switch moves at once; the app sets `checked`. |

A value the app keeps (it turns the flip down) moves the switch back. Its colors follow the theme's tokens and the appearance shown, in place, without the view being made again: on iOS it is on in `primary`; on macOS it wears the user's accent color, as every Mac switch does (AppKit gives a switch no color of its own).

## SegmentedControl

Picks one of a few options in place, with `nsh/base`'s `Select` props. iOS and macOS.

| Prop | Rust | Type | Default | Description |
|---|---|---|---|---|
| `items` | `.items(..)` | `SegmentedControlItem[]` | `[]` | The segments, in order. |
| `value` | `.value(..)` | `string \| null` | `null` | The chosen segment's `value`; `null` (or a value no segment has) for none. |
| `disabled` | `.disabled(..)` | `boolean` | `false` | No segment can be chosen: the system dims the control. |
| `accessibilityLabel` | `.accessibility_label(..)` | `string` | none | What VoiceOver says of the control: the setting it chooses. |
| `onChange` | `.on_change(\|value: &SharedString\| ..)` | `({ value }) => void` | | The user chose another segment: its `value`. The control shows the choice at once; the app sets `value`. |

A `SegmentedControlItem` is `nsh/base`'s `SelectItem`: a `value`, a `title` (what the segment shows and what VoiceOver says) and `disabled`, plus an optional `icon` (an [SF Symbol](https://developer.apple.com/sf-symbols/) shown in place of the title). In Rust: `SegmentedControlItem::new(value, title).icon(name).disabled(true)`.

New `items` change the segments in place (the same number of segments keeps the control, so a renamed segment does not flash); a new `value` only moves the selection. A width the style gives is shared by the segments.

## Good to know

- **Only what changed reaches the view.** Each prop is sent on its own as it changes: a flip the app takes sends `checked` alone, a choice sends the selection alone, a new theme or appearance sends the switch's colors alone. Nothing runs per frame.
- **The controls are registered by the apps `nsh` builds** (`nsh run`, `nsh package`). A native app that embeds NSH views in a build of its own registers its native components itself, so these controls show nothing there.
- The native components are named `nsh-system-controls/switch` and `nsh-system-controls/segmented-control` (`SWITCH_COMPONENT`, `SEGMENTED_CONTROL_COMPONENT` in Rust); names under `nsh/` are NSH's own.

## Developing

`cargo test` runs the controls headless: what each element sends its native view on each change, and how the user's choices come back. Check the platform code on its targets with `cargo clippy --all-targets --target aarch64-apple-ios` and `--target aarch64-apple-darwin`.

The props and events live once, in `src/switch.rs` and `src/segmented_control.rs`; each platform's file (`src/ios.rs`, `src/macos.rs`) only makes the view, applies each prop as it changes and reports the user's change.

## License

Apache-2.0, as NSH.
