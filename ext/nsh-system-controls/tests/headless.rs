//! The controls run headless in an engine with a Rust root: what each
//! element sends its native component (and only what changed), the user's
//! choices coming back as `nsh/base`'s events, and where the controls take
//! no room.

use std::{
    sync::mpsc::{Receiver, Sender, channel},
    time::Duration,
};

use nsh_core::{
    ApproxTextEngine, Command, EventKind, EventPayload, MountBatch, MountItem,
    element::{AdaptiveColor, Root, Tokens, declarations, set_color_scheme},
    platform::{Appearance, Os, is_reserved_component},
    prelude::*,
};
use nsh_engine::{Engine, EngineConfig, Environment, MountSink};
use nsh_system_controls::{
    SEGMENTED_CONTROL_COMPONENT, SWITCH_COMPONENT, SegmentedControlItem, segmented_control, switch,
};
use serde_json::{Value, json};

struct ChannelSink(Sender<MountBatch>);

impl MountSink for ChannelSink {
    fn submit(&self, batch: MountBatch) {
        let _ = self.0.send(batch);
    }
}

/// Runs `root` on `os`.
fn start(root: Root, os: Os) -> (Engine, Receiver<MountBatch>) {
    let (tx, rx) = channel();
    let config = EngineConfig {
        environment: Environment {
            os,
            ..Environment::default()
        },
        ..EngineConfig::new(root)
    };
    let engine = Engine::start(config, || ApproxTextEngine, ChannelSink(tx)).unwrap();
    (engine, rx)
}

/// The batches until one shows the text `wanted` (or nothing came for
/// 500ms).
fn until(rx: &Receiver<MountBatch>, wanted: &str) -> Vec<MountBatch> {
    let mut batches = Vec::new();
    while let Ok(batch) = rx.recv_timeout(Duration::from_millis(500)) {
        let done = batch
            .items
            .iter()
            .any(|item| matches!(item, MountItem::Text { text, .. } if text.text == wanted));
        batches.push(batch);
        if done {
            break;
        }
    }
    batches
}

/// The id of the first `component` mounted in `batches`.
fn component(batches: &[MountBatch], component: &str) -> Option<u32> {
    batches
        .iter()
        .flat_map(|batch| &batch.items)
        .find_map(|item| match item {
            MountItem::Component { id, name } if &**name == component => Some(*id),
            _ => None,
        })
}

/// Every prop element `id` was sent in `batches`, in order: what its
/// native view is told.
fn sent(batches: &[MountBatch], id: u32) -> Vec<(String, Option<Value>)> {
    batches
        .iter()
        .flat_map(|batch| &batch.items)
        .filter_map(|item| match item {
            MountItem::ComponentProps { id: c, props } if *c == id => Some(props),
            _ => None,
        })
        .flatten()
        .map(|(name, value)| (name.to_string(), value.clone()))
        .collect()
}

/// The commands element `id` was given in `batches`: what its native view
/// is told outside its props.
fn commands(batches: &[MountBatch], id: u32) -> Vec<(String, Value)> {
    batches
        .iter()
        .flat_map(|batch| &batch.items)
        .filter_map(|item| match item {
            MountItem::Command {
                id: c,
                command: Command::Native { name, args },
            } if *c == id => Some((name.to_string(), args.clone())),
            _ => None,
        })
        .collect()
}

fn names(props: &[(String, Option<Value>)]) -> Vec<&str> {
    props.iter().map(|(name, _)| name.as_str()).collect()
}

/// The user's action on native component `id`: its event `name`.
fn native_event(engine: &Engine, id: u32, name: &str, data: Value) {
    engine.control().dispatch_event(
        id,
        EventKind::NativeEvent,
        EventPayload::Native {
            name: name.into(),
            data,
        },
    );
}

// --- Switch ------------------------------------------------------------------

#[component]
fn Setting() -> impl IntoElement {
    let on = signal(false);
    view()
        .child(
            switch()
                .checked(move || on.get())
                .accessibility_label("Notifications")
                .on_change(move |checked: &bool| on.set(*checked)),
        )
        .child(text(move || format!("On: {}", on.get())))
}

#[component]
fn Locked() -> impl IntoElement {
    let asked = signal(0u32);
    view()
        .child(switch().on_change(move |_: &bool| asked.update(|n| *n += 1)))
        .child(text(move || format!("Asked: {}", asked.get())))
}

/// The switch is the system's on iOS and macOS: it is told each
/// prop once, the user's flip comes back as `onChange({ checked })`, and
/// then the view hears one thing: the app's new `checked`, or, where the
/// app kept its value, a `checked` command that moves the switch back.
#[test]
fn the_switch_reports_a_flip_and_is_told_only_its_value() {
    for os in [Os::Ios, Os::MacOs] {
        let (engine, rx) = start(Root::of::<Setting>(), os);
        let initial = until(&rx, "On: false");
        let id = component(&initial, SWITCH_COMPONENT).expect("a switch");
        let mut told = vec!["checked", "disabled", "accessibilityLabel"];
        // macOS's switch wears the user's accent color: no theme colors.
        if os == Os::Ios {
            told.push("colors");
        }
        assert_eq!(names(&sent(&initial, id)), told, "{os:?}");

        native_event(&engine, id, "change", json!(true));
        // Everything that comes, till the engine is idle.
        let flipped = until(&rx, "");
        assert_eq!(
            sent(&flipped, id),
            [("checked".into(), Some(json!(true)))],
            "{os:?}"
        );
        assert_eq!(commands(&flipped, id), [], "{os:?}");

        let (engine, rx) = start(Root::of::<Locked>(), os);
        let id = component(&until(&rx, "Asked: 0"), SWITCH_COMPONENT).expect("a switch");
        native_event(&engine, id, "change", json!(true));
        let refused = until(&rx, "");
        assert_eq!(sent(&refused, id), [], "{os:?}");
        assert_eq!(
            commands(&refused, id),
            [("checked".into(), json!(false))],
            "{os:?}"
        );
    }
}

#[component]
fn Darkening() -> impl IntoElement {
    let dark = signal(false);
    spawn(async move {
        set_color_scheme(Appearance::Dark);
        dark.set(true);
    });
    view()
        .child(switch())
        .child(text(move || format!("Dark: {}", dark.get())))
}

/// A new appearance (or theme) recolors iOS's switch in place: only its
/// `colors` are sent again, the theme's `primary` as `0xRRGGBBAA`.
#[test]
fn a_new_appearance_sends_only_the_switch_colors() {
    let mut tokens = Tokens::default();
    tokens.set_color("primary", AdaptiveColor::rgb(0xffffff, 0x000000));
    let (_engine, rx) = start(Root::of::<Darkening>().tokens(tokens), Os::Ios);
    let initial = until(&rx, "Dark: false");
    let id = component(&initial, SWITCH_COMPONENT).expect("a switch");
    let light = sent(&initial, id);
    let darkened = sent(&until(&rx, "Dark: true"), id);
    assert_eq!(names(&darkened), ["colors"]);
    let colors = |props: &[(String, Option<Value>)]| {
        props
            .iter()
            .rfind(|(n, _)| n == "colors")
            .and_then(|(_, v)| v.clone())
    };
    let (light, dark) = (colors(&light), colors(&darkened));
    assert!(
        matches!(&dark, Some(Value::Array(colors)) if colors.len() == 1 && colors.iter().all(Value::is_u64)),
        "{dark:?}"
    );
    assert_ne!(light, dark);
}

/// Where the system has no switch (Android, Windows, Linux, the web) the
/// element takes no room and mounts no native view.
#[test]
fn the_switch_shows_nothing_elsewhere() {
    for os in [Os::Android, Os::Windows, Os::Linux, Os::Web] {
        let (_engine, rx) = start(Root::of::<Setting>(), os);
        let batches = until(&rx, "On: false");
        assert_eq!(component(&batches, SWITCH_COMPONENT), None, "{os:?}");
    }
}

// --- SegmentedControl --------------------------------------------------------

#[component]
fn Theme() -> impl IntoElement {
    let theme = signal(SharedString::from("light"));
    view()
        .child(
            segmented_control()
                .items(vec![
                    SegmentedControlItem::new("light", "Light").icon("sun.max"),
                    SegmentedControlItem::new("dark", "Dark"),
                    SegmentedControlItem::new("system", "System").disabled(true),
                ])
                .value(move || Some(theme.get()))
                .accessibility_label("Theme")
                .on_change(move |value: &SharedString| theme.set(value.clone())),
        )
        .child(text(move || format!("Theme: {}", theme.get())))
}

/// The segmented control is the system's on iOS and macOS. Its segments
/// reach it once, as `nsh/base`'s `Select` items; the user's choice comes
/// back as `onChange({ value })`, and a new value only moves the selection.
#[test]
fn the_segmented_control_reports_a_choice_and_only_moves_the_selection() {
    for os in [Os::Ios, Os::MacOs] {
        let (engine, rx) = start(Root::of::<Theme>(), os);
        let initial = until(&rx, "Theme: light");
        let id = component(&initial, SEGMENTED_CONTROL_COMPONENT).expect("a segmented control");
        assert_eq!(
            sent(&initial, id),
            [
                (
                    "items".into(),
                    Some(json!([
                        { "value": "light", "title": "Light", "icon": "sun.max" },
                        { "value": "dark", "title": "Dark" },
                        { "value": "system", "title": "System", "disabled": true },
                    ]))
                ),
                ("selected".into(), Some(json!(0))),
                ("disabled".into(), Some(json!(false))),
                ("accessibilityLabel".into(), Some(json!("Theme"))),
            ],
            "{os:?}"
        );

        native_event(&engine, id, "change", json!(1));
        let chosen = until(&rx, "Theme: dark");
        assert_eq!(
            sent(&chosen, id),
            [("selected".into(), Some(json!(1)))],
            "{os:?}"
        );
    }
}

/// Android, Windows, Linux and the web have no segmented control.
#[test]
fn the_segmented_control_shows_nothing_elsewhere() {
    for os in [Os::Android, Os::Windows, Os::Linux, Os::Web] {
        let (_engine, rx) = start(Root::of::<Theme>(), os);
        let batches = until(&rx, "Theme: light");
        assert_eq!(
            component(&batches, SEGMENTED_CONTROL_COMPONENT),
            None,
            "{os:?}"
        );
    }
}

// --- The TSX face ------------------------------------------------------------

/// TSX gets the controls with `nsh/base`'s props and events (`Switch`'s,
/// and `Select`'s for the segmented control), and their native components
/// are the crate's own: names under `nsh/` are NSH's.
#[test]
fn tsx_gets_nsh_bases_props_and_events() {
    let declared = declarations(&nsh_system_controls::__nsh_native_module(), &[]);
    for wanted in [
        "export declare const Switch: ((props: SwitchProps) => JSX.Element);",
        "  checked?: boolean;",
        "  disabled?: boolean;",
        "  accessibilityLabel?: string | null;",
        "  onChange?: (event: { checked: boolean }) => void;",
        "export declare const SegmentedControl: ((props: SegmentedControlProps) => JSX.Element);",
        "export interface SegmentedControlProps extends Omit<ComponentHostProps, \"accessibilityLabel\"> {",
        "export interface SegmentedControlItem {\n  value: string;\n  title: string;",
        "  items?: (SegmentedControlItem)[];",
        "  value?: string | null;",
        "  onChange?: (event: { value: string }) => void;",
    ] {
        assert!(declared.contains(wanted), "no {wanted} in\n{declared}");
    }
    for name in [SEGMENTED_CONTROL_COMPONENT, SWITCH_COMPONENT] {
        assert!(!is_reserved_component(name), "{name}");
    }
}
