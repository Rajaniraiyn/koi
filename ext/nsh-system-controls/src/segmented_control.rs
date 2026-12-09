//! [`SegmentedControl`]: the system's segmented control, iOS's and
//! macOS's, with `nsh/base`'s `Select` props (`items`, `value`,
//! `onChange({ value })`).

use nsh_core::{
    JsonValue,
    element::{NativeEvent, native},
    prelude::*,
};
use serde::Serialize;

use crate::{SEGMENTED_CONTROL_COMPONENT, label, system_draws};

/// One segment of a [`SegmentedControl`], as `nsh/base`'s `SelectItem`.
/// The platforms read the same type back from the element's `items`.
#[derive(Debug, Clone, Default, PartialEq, JsObject, Serialize)]
#[non_exhaustive]
pub struct SegmentedControlItem {
    /// What choosing it sets the value to: unique among the items.
    pub value: String,
    /// Its title: what the segment shows and what VoiceOver says (with an
    /// icon, only what VoiceOver says).
    pub title: String,
    /// Its icon, an SF Symbol's name (`"sun.max"`), shown in place of the
    /// title.
    #[prop(skip_none)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// The user cannot choose it (default false): the system dims it.
    #[prop(default)]
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub disabled: bool,
}

impl SegmentedControlItem {
    /// A segment that sets `value`, titled `title`.
    pub fn new(value: impl Into<String>, title: impl Into<String>) -> Self {
        Self {
            value: value.into(),
            title: title.into(),
            ..Self::default()
        }
    }

    /// Its icon, an SF Symbol's name ([`SegmentedControlItem::icon`]).
    pub fn icon(mut self, name: impl Into<String>) -> Self {
        self.icon = Some(name.into());
        self
    }

    /// Whether the user cannot choose it
    /// ([`SegmentedControlItem::disabled`]).
    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }
}

/// The props of [`SegmentedControl`], as `nsh/base`'s `Select` names them.
#[derive(Debug, Clone, PartialEq, Props)]
pub struct SegmentedControlProps {
    /// The segments, in order.
    #[prop(default)]
    pub items: Prop<Vec<SegmentedControlItem>>,
    /// The chosen segment's `value`, `null` (or a value no segment has) for
    /// none. The app owns it: the user's choice is reported with
    /// `onChange`.
    pub value: Prop<Option<SharedString>>,
    /// No segment can be chosen (default false): the system dims the
    /// control and VoiceOver says it is dimmed.
    #[prop(default)]
    pub disabled: Prop<bool>,
    /// What VoiceOver says of the control: the setting it chooses
    /// (`"Theme"`).
    pub accessibility_label: Prop<Option<SharedString>>,
}

/// The events of a [`SegmentedControl`].
#[derive(Debug, Clone, PartialEq, Event)]
pub enum SegmentedControlEvent {
    /// The user chose another segment: its `value`. The control shows the
    /// choice at once, as the system's does; the app sets `value`.
    #[args(value)]
    Change(SharedString),
}

/// The system's segmented control: a `UISegmentedControl` on iOS (Liquid
/// Glass on iOS 26 and later), an `NSSegmentedControl` on macOS, in the
/// system's look, behavior, VoiceOver and keyboard focus. Its size is the
/// system's where the style leaves it open (a width the style gives is
/// shared by the segments). New `items` change the segments in place; a
/// new `value` only moves the selection. Elsewhere (Android, Windows,
/// Linux, the web, terminals): there it takes no room and shows
/// nothing, and the app shows its choice with `nsh/base`'s controls.
#[component]
pub fn SegmentedControl(
    props: SegmentedControlProps,
    cx: Scope<SegmentedControlEvent>,
) -> impl IntoElement {
    if !system_draws() {
        return view().hidden().into_element();
    }
    let items = props.items;
    native(SEGMENTED_CONTROL_COMPONENT)
        .prop("items", move || {
            items.with(|items| serde_json::to_value(items).unwrap_or_default())
        })
        // The platforms select by index: -1 for none.
        .prop("selected", move || {
            let value = props.value.get();
            let index = items.with(|items| {
                items
                    .iter()
                    .position(|item| Some(item.value.as_str()) == value.as_deref())
            });
            JsonValue::from(index.map_or(-1, |index| index as i64))
        })
        .prop("disabled", move || JsonValue::Bool(props.disabled.get()))
        .prop("accessibilityLabel", move || {
            label(props.accessibility_label.get())
        })
        .on_native_event(move |event: &NativeEvent| {
            let chosen = event.data.as_u64().and_then(|index| {
                items.with_untracked(|items| Some(items.get(index as usize)?.value.clone()))
            });
            if &*event.name == "change"
                && let Some(value) = chosen
            {
                cx.emit(SegmentedControlEvent::Change(value.into()));
            }
        })
        .into_element()
}
