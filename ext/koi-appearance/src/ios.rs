//! iOS: the user picks no accent; an app's controls take UIKit's tint, `systemBlue`, in its light and dark shades.
//! iOS's Increase Contrast and Reduce Transparency are not read yet (`UIAccessibility`, which nsh does not report).

use nsh_core::Color;

use crate::{Accent, SystemLook};

pub(crate) fn follow(publish: fn(SystemLook)) {
    publish(SystemLook { accent: Some(Accent { light: Color(0x007a_ffff), dark: Color(0x0a84_ffff) }), ..SystemLook::default() });
}
