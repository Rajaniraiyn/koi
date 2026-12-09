//! macOS: the accent (`NSColor.controlAccentColor`, the user's choice in System Settings › Appearance; blue for
//! Multicolor) and the accessibility display options (`NSWorkspace`'s Increase Contrast and Reduce Transparency). AppKit
//! posts a notification on the main thread as either changes, where the observers read them again.

use std::ptr::NonNull;

use block2::RcBlock;
use nsh_core::Color;
use objc2_app_kit::{NSColor, NSColorSpace, NSSystemColorsDidChangeNotification, NSWorkspace, NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification};
use objc2_foundation::{NSNotification, NSNotificationCenter};

use crate::{Accent, SystemLook, channel};

pub(crate) fn follow(publish: fn(SystemLook)) {
    publish(read());
    let changed = RcBlock::new(move |_: NonNull<NSNotification>| publish(read()));
    let workspace = NSWorkspace::sharedWorkspace();
    // SAFETY: the names are AppKit's constants, no object filters the notifications, and the block (which reads and
    // publishes, both thread safe) runs on the posting thread.
    unsafe {
        let colors =
            NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(Some(NSSystemColorsDidChangeNotification), None, None, &changed);
        let display = workspace.notificationCenter().addObserverForName_object_queue_usingBlock(
            Some(NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification),
            None,
            None,
            &changed,
        );
        // Observed for the life of the process.
        std::mem::forget((colors, display));
    }
}

fn read() -> SystemLook {
    let workspace = NSWorkspace::sharedWorkspace();
    SystemLook {
        accent: accent(),
        contrast: workspace.accessibilityDisplayShouldIncreaseContrast(),
        reduce_transparency: workspace.accessibilityDisplayShouldReduceTransparency(),
    }
}

/// The accent in sRGB. It is a dynamic color whose shades barely differ between the appearances, so one color serves
/// both, and Koi fits it to each scheme's surfaces.
fn accent() -> Option<Accent> {
    let color = NSColor::controlAccentColor().colorUsingColorSpace(&NSColorSpace::sRGBColorSpace())?;
    let [r, g, b] = [color.redComponent(), color.greenComponent(), color.blueComponent()].map(|value| channel(value.clamp(0.0, 1.0)));
    Some(Accent::single(Color::rgba(r?, g?, b?, 255)))
}
