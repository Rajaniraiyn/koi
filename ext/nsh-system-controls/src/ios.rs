//! The controls on iOS: UIKit's `UISwitch` and `UISegmentedControl`, in
//! the system's look (Liquid Glass when linked against the iOS 26 SDK and
//! run on iOS 26 or later), motion, haptics and VoiceOver. Each element's
//! view applies a prop as it changes and reports the user's change from a
//! `UIAction`.

use std::{ptr::NonNull, rc::Rc};

use block2::RcBlock;
use nsh_core::{JsonValue, element::from_json};
use nsh_platform_ios::{ComponentContext, ComponentFactory, Components, NativeComponent};
use objc2::{MainThreadMarker, MainThreadOnly, msg_send, rc::Retained};
use objc2_core_foundation::{CGRect, CGSize};
use objc2_foundation::NSString;
use objc2_ui_kit::{
    UIAction, UIColor, UIControl, UIControlEvents, UIImage, UISegmentedControl, UISwitch, UIView,
};

use crate::{SEGMENTED_CONTROL_COMPONENT, SWITCH_COMPONENT, SegmentedControlItem};

/// Registers the controls on `components`.
pub(crate) fn register(components: &Components) {
    components.register(SWITCH_COMPONENT, factory(make_switch));
    components.register(SEGMENTED_CONTROL_COMPONENT, factory(make_segmented_control));
}

/// A factory of `make`'s controls, made on the main thread.
fn factory(
    make: fn(MainThreadMarker, ComponentContext) -> Box<dyn NativeComponent>,
) -> ComponentFactory {
    Rc::new(move |context: ComponentContext| {
        make(
            MainThreadMarker::new().expect("controls are made on the main thread"),
            context,
        )
    })
}

/// Reports each change of `control` the user makes with `changed`, given
/// the control. The control keeps the action, so the block holds it weakly.
fn on_change<C: objc2::Message + AsRef<UIControl> + 'static>(
    control: &Retained<C>,
    mtm: MainThreadMarker,
    changed: impl Fn(&C) + 'static,
) {
    let weak = objc2::rc::Weak::from_retained(control);
    let block = RcBlock::new(move |_: NonNull<UIAction>| {
        if let Some(control) = weak.load() {
            changed(&control);
        }
    });
    // SAFETY: the handler is a block UIKit copies; it runs on the main
    // thread, as the control's events do.
    let action = unsafe { UIAction::actionWithHandler(RcBlock::as_ptr(&block), mtm) };
    (**control)
        .as_ref()
        .addAction_forControlEvents(&action, UIControlEvents::ValueChanged);
}

/// Reports `view`'s own size, for the dimensions the style leaves open.
fn report_size(view: &UIView, context: &ComponentContext) {
    let size = view.sizeThatFits(CGSize::new(0.0, 0.0));
    context.set_size(size.width as f32, size.height as f32);
}

/// What VoiceOver says of `view`: the `accessibilityLabel` prop, `null`
/// for none.
fn set_label(view: &UIView, value: Option<&JsonValue>) {
    let label = value.and_then(JsonValue::as_str).map(NSString::from_str);
    // SAFETY: UIAccessibility's NSString property, which every NSObject
    // has; nil removes it.
    let _: () = unsafe { msg_send![view, setAccessibilityLabel: label.as_deref()] };
}

fn flag(value: Option<&JsonValue>) -> bool {
    value.and_then(JsonValue::as_bool).unwrap_or(false)
}

struct SystemSwitch(Retained<UISwitch>);

impl NativeComponent for SystemSwitch {
    fn view(&self) -> &UIView {
        &self.0
    }

    /// `checked`: the value the app kept, after the user's flip.
    fn command(&mut self, name: &str, args: &JsonValue) {
        self.set_prop(name, Some(args));
    }

    fn set_prop(&mut self, name: &str, value: Option<&JsonValue>) {
        let switch = &self.0;
        match name {
            // The value it already shows (the user's flip the app took)
            // moves nothing; another moves as the system moves it.
            "checked" => {
                let on = flag(value);
                if switch.isOn() != on {
                    switch.setOn_animated(on, switch.window().is_some());
                }
            }
            "disabled" => switch.setEnabled(!flag(value)),
            "accessibilityLabel" => set_label(switch, value),
            // On in the theme's `primary` (the first of the colors), else the
            // system's green.
            "colors" => {
                let primary = value.and_then(|colors| colors.get(0)?.as_u64());
                let color = primary.map(|rgba| {
                    let (r, g, b, a) = nsh_core::Color(rgba as u32).to_f64();
                    UIColor::colorWithRed_green_blue_alpha(r, g, b, a)
                });
                switch.setOnTintColor(color.as_deref());
            }
            _ => {}
        }
    }
}

fn make_switch(mtm: MainThreadMarker, context: ComponentContext) -> Box<dyn NativeComponent> {
    let switch = UISwitch::initWithFrame(UISwitch::alloc(mtm), CGRect::default());
    let emit = context.clone();
    on_change(&switch, mtm, move |switch: &UISwitch| {
        emit.emit("change", JsonValue::Bool(switch.isOn()));
    });
    report_size(&switch, &context);
    Box::new(SystemSwitch(switch))
}

struct SystemSegmentedControl {
    control: Retained<UISegmentedControl>,
    context: ComponentContext,
}

impl NativeComponent for SystemSegmentedControl {
    fn view(&self) -> &UIView {
        &self.control
    }

    fn set_prop(&mut self, name: &str, value: Option<&JsonValue>) {
        let control = &self.control;
        match name {
            "items" => {
                let items: Vec<SegmentedControlItem> =
                    value.and_then(|v| from_json(v).ok()).unwrap_or_default();
                // In place while their number is kept (no flash of the
                // control), made again otherwise.
                if control.numberOfSegments() != items.len() {
                    control.removeAllSegments();
                    for index in 0..items.len() {
                        control.insertSegmentWithTitle_atIndex_animated(None, index, false);
                    }
                }
                for (index, item) in items.iter().enumerate() {
                    show(control, index, item);
                }
                report_size(control, &self.context);
            }
            "selected" => {
                let index = value.and_then(JsonValue::as_i64).unwrap_or(-1);
                // Don't interrupt UIKit's selection transition when the app
                // echoes the user's choice.
                if control.selectedSegmentIndex() != index as isize {
                    control.setSelectedSegmentIndex(index as isize);
                }
            }
            "disabled" => control.setEnabled(!flag(value)),
            "accessibilityLabel" => set_label(control, value),
            _ => {}
        }
    }
}

/// Shows `item` at `index`: its icon (an SF Symbol, which VoiceOver names
/// by the title) or its title, never both, and whether it can be chosen.
fn show(control: &UISegmentedControl, index: usize, item: &SegmentedControlItem) {
    let title = NSString::from_str(&item.title);
    let image = item
        .icon
        .as_deref()
        .and_then(|icon| UIImage::systemImageNamed(&NSString::from_str(icon)));
    if let Some(image) = &image {
        // SAFETY: UIAccessibility's NSString property, which every NSObject
        // has.
        let _: () = unsafe { msg_send![&**image, setAccessibilityLabel: &*title] };
    }
    control.setTitle_forSegmentAtIndex(image.is_none().then_some(&*title), index);
    control.setImage_forSegmentAtIndex(image.as_deref(), index);
    control.setEnabled_forSegmentAtIndex(!item.disabled, index);
}

fn make_segmented_control(
    mtm: MainThreadMarker,
    context: ComponentContext,
) -> Box<dyn NativeComponent> {
    let control =
        UISegmentedControl::initWithFrame(UISegmentedControl::alloc(mtm), CGRect::default());
    let emit = context.clone();
    on_change(&control, mtm, move |control: &UISegmentedControl| {
        if let Ok(index) = u64::try_from(control.selectedSegmentIndex()) {
            emit.emit("change", index.into());
        }
    });
    Box::new(SystemSegmentedControl { control, context })
}
