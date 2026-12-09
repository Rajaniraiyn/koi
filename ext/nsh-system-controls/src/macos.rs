//! The controls on macOS: AppKit's `NSSwitch` and `NSSegmentedControl`
//! (select-one, its segments sharing a width the style gives), in the
//! system's look, Full Keyboard Access and VoiceOver, following the
//! window's appearance. Each element's view applies a prop as it changes
//! and reports the user's change through its [`ActionTarget`], AppKit's
//! target and action.
//!
//! The switch wears the user's accent color: AppKit gives a switch no color
//! of its own, so the theme's colors are not sent here.

use std::rc::Rc;

use nsh_core::{JsonValue, element::from_json};
use nsh_platform_macos::{ComponentContext, ComponentFactory, Components, NativeComponent};
use objc2::{
    DefinedClass, MainThreadMarker, MainThreadOnly, Message, define_class, msg_send, rc::Retained,
    sel,
};
use objc2_app_kit::{
    NSControl, NSControlStateValueOff, NSControlStateValueOn, NSImage, NSSegmentDistribution,
    NSSegmentSwitchTracking, NSSegmentedControl, NSSwitch, NSView,
};
use objc2_core_foundation::{CGRect, CGSize};
use objc2_foundation::{NSObject, NSObjectProtocol, NSString};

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

define_class!(
    /// The target of a control's action: what its element does with the
    /// user's change, given the control the action came from.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = Box<dyn Fn(&NSControl)>]
    #[name = "NshSystemControlsActionTarget"]
    struct ActionTarget;

    unsafe impl NSObjectProtocol for ActionTarget {}

    impl ActionTarget {
        #[unsafe(method(controlChanged:))]
        fn changed(&self, sender: &NSControl) {
            (self.ivars())(sender);
        }
    }
);

/// A control and the target of its action, which AppKit holds weakly: the
/// element keeps both.
struct Control<C> {
    control: Retained<C>,
    _target: Retained<ActionTarget>,
    context: ComponentContext,
}

impl<C: Message + AsRef<NSControl>> Control<C> {
    /// `control`, reporting each change the user makes with `changed`.
    fn new(
        control: Retained<C>,
        mtm: MainThreadMarker,
        context: ComponentContext,
        changed: impl Fn(&NSControl) + 'static,
    ) -> Self {
        let changed: Box<dyn Fn(&NSControl)> = Box::new(changed);
        let target = ActionTarget::alloc(mtm).set_ivars(changed);
        // SAFETY: NSObject's initializer.
        let target: Retained<ActionTarget> = unsafe { msg_send![super(target), init] };
        let ns: &NSControl = (*control).as_ref();
        // SAFETY: the target answers the action and lives as long as the
        // control.
        unsafe {
            ns.setTarget(Some(&target));
            ns.setAction(Some(sel!(controlChanged:)));
        }
        let made = Self {
            control,
            _target: target,
            context,
        };
        made.report_size();
        made
    }

    fn ns(&self) -> &NSControl {
        (*self.control).as_ref()
    }

    /// The control's own size, for the dimensions the style leaves open.
    fn report_size(&self) {
        let size = self.ns().sizeThatFits(CGSize::new(0.0, 0.0));
        self.context.set_size(size.width as f32, size.height as f32);
    }

    fn view(&self) -> Retained<NSView> {
        let view: &NSView = self.ns();
        view.retain()
    }

    /// The props every control takes: `disabled` and `accessibilityLabel`.
    fn set_common(&self, name: &str, value: Option<&JsonValue>) {
        match name {
            "disabled" => self.ns().setEnabled(!flag(value)),
            "accessibilityLabel" => {
                let label = value.and_then(JsonValue::as_str).map(NSString::from_str);
                // SAFETY: NSAccessibility's NSString property, which every
                // NSView has; nil removes it.
                let _: () =
                    unsafe { msg_send![self.ns(), setAccessibilityLabel: label.as_deref()] };
            }
            _ => {}
        }
    }
}

fn flag(value: Option<&JsonValue>) -> bool {
    value.and_then(JsonValue::as_bool).unwrap_or(false)
}

struct SystemSwitch(Control<NSSwitch>);

impl NativeComponent for SystemSwitch {
    fn view(&self) -> Retained<NSView> {
        self.0.view()
    }

    /// `checked`: the value the app kept, after the user's flip.
    fn command(&mut self, name: &str, args: &JsonValue) {
        self.set_prop(name, Some(args));
    }

    fn set_prop(&mut self, name: &str, value: Option<&JsonValue>) {
        if name != "checked" {
            return self.0.set_common(name, value);
        }
        let state = if flag(value) {
            NSControlStateValueOn
        } else {
            NSControlStateValueOff
        };
        if self.0.control.state() != state {
            self.0.control.setState(state);
        }
    }
}

fn make_switch(mtm: MainThreadMarker, context: ComponentContext) -> Box<dyn NativeComponent> {
    let switch = NSSwitch::initWithFrame(NSSwitch::alloc(mtm), CGRect::default());
    let emit = context.clone();
    let switch = Control::new(switch, mtm, context, move |control| {
        if let Some(switch) = control.downcast_ref::<NSSwitch>() {
            emit.emit(
                "change",
                JsonValue::Bool(switch.state() == NSControlStateValueOn),
            );
        }
    });
    Box::new(SystemSwitch(switch))
}

struct SystemSegmentedControl(Control<NSSegmentedControl>);

impl NativeComponent for SystemSegmentedControl {
    fn view(&self) -> Retained<NSView> {
        self.0.view()
    }

    fn set_prop(&mut self, name: &str, value: Option<&JsonValue>) {
        let control = &self.0.control;
        match name {
            "items" => {
                let items: Vec<SegmentedControlItem> =
                    value.and_then(|v| from_json(v).ok()).unwrap_or_default();
                control.setSegmentCount(items.len() as isize);
                for (index, item) in items.iter().enumerate() {
                    show(control, index as isize, item);
                }
                self.0.report_size();
            }
            "selected" => {
                let index = value.and_then(JsonValue::as_i64).unwrap_or(-1) as isize;
                if control.selectedSegment() != index {
                    control.setSelectedSegment(index);
                }
            }
            _ => self.0.set_common(name, value),
        }
    }
}

/// Shows `item` at `index`: its icon (an SF Symbol, which VoiceOver names
/// and its tooltip shows by the title) or its title, never both, and
/// whether it can be chosen.
fn show(control: &NSSegmentedControl, index: isize, item: &SegmentedControlItem) {
    let title = NSString::from_str(&item.title);
    let image = item.icon.as_deref().and_then(|icon| {
        NSImage::imageWithSystemSymbolName_accessibilityDescription(
            &NSString::from_str(icon),
            Some(&title),
        )
    });
    let untitled = NSString::new();
    control.setImage_forSegment(image.as_deref(), index);
    control.setLabel_forSegment(if image.is_some() { &untitled } else { &title }, index);
    control.setToolTip_forSegment(image.is_some().then_some(&*title), index);
    control.setEnabled_forSegment(!item.disabled, index);
}

fn make_segmented_control(
    mtm: MainThreadMarker,
    context: ComponentContext,
) -> Box<dyn NativeComponent> {
    let control =
        NSSegmentedControl::initWithFrame(NSSegmentedControl::alloc(mtm), CGRect::default());
    control.setTrackingMode(NSSegmentSwitchTracking::SelectOne);
    control.setSegmentDistribution(NSSegmentDistribution::FillEqually);
    let emit = context.clone();
    Box::new(SystemSegmentedControl(Control::new(
        control,
        mtm,
        context,
        move |control| {
            let index = control
                .downcast_ref::<NSSegmentedControl>()
                .map_or(-1, |control| control.selectedSegment());
            if let Ok(index) = u64::try_from(index) {
                emit.emit("change", index.into());
            }
        },
    )))
}
