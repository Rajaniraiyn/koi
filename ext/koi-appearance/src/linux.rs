//! Linux: the XDG desktop portal's settings (`org.freedesktop.portal.Settings`), the same on GNOME, KDE and the
//! desktops whose portal backend carries them: `org.freedesktop.appearance` `accent-color` (red, green and blue from 0
//! to 1, out of range when unset) and `contrast` (1: higher). D-Bus is talked to on a thread of its own, which reads
//! them once and then follows `SettingChanged`; without a portal, nothing is published and Koi's accent stands.
//! Linux has no setting for transparency.

use nsh_core::Color;
use zbus::{
    blocking::{Connection, Proxy},
    zvariant::{OwnedValue, Value},
};

use crate::{Accent, SystemLook, channel};

const APPEARANCE: &str = "org.freedesktop.appearance";

pub(crate) fn follow(publish: fn(SystemLook)) {
    // Without a session bus or a settings portal (a bare window manager) there is nothing to follow.
    let _ = std::thread::Builder::new().name("koi-appearance".into()).spawn(move || watch(publish));
}

fn watch(publish: fn(SystemLook)) -> zbus::Result<()> {
    let connection = Connection::session()?;
    let portal = Proxy::new(&connection, "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop", "org.freedesktop.portal.Settings")?;
    let read = |key: &str| {
        portal
            .call::<_, _, OwnedValue>("ReadOne", &(APPEARANCE, key))
            // Portals before version 2 have only the deprecated `Read`, which wraps the value once more.
            .or_else(|_| portal.call::<_, _, OwnedValue>("Read", &(APPEARANCE, key)))
            .ok()
    };
    let mut look = SystemLook::default();
    for key in ["accent-color", "contrast"] {
        if let Some(value) = read(key) {
            apply(&mut look, key, &value);
        }
    }
    publish(look.clone());
    for message in portal.receive_signal("SettingChanged")? {
        let Ok((namespace, key, value)) = message.body().deserialize::<(String, String, OwnedValue)>() else { continue };
        if namespace == APPEARANCE && apply(&mut look, &key, &value) {
            publish(look.clone());
        }
    }
    Ok(())
}

/// Takes a portal setting into `look`: whether it is one Koi follows.
fn apply(look: &mut SystemLook, key: &str, value: &Value<'_>) -> bool {
    match (key, unwrap(value)) {
        ("accent-color", Value::Structure(rgb)) => {
            let rgb: Vec<f64> = rgb.fields().iter().filter_map(|field| f64::try_from(unwrap(field)).ok()).collect();
            look.accent = accent(&rgb);
            true
        }
        ("contrast", Value::U32(contrast)) => {
            look.contrast = *contrast == 1;
            true
        }
        _ => false,
    }
}

/// The portal's accent; `None` when unset (out of range) or malformed.
fn accent(rgb: &[f64]) -> Option<Accent> {
    let [r, g, b] = rgb else { return None };
    Some(Accent::single(Color::rgba(channel(*r)?, channel(*g)?, channel(*b)?, 255)))
}

/// The value inside variants (`Read` wraps it twice).
fn unwrap<'a>(value: &'a Value<'a>) -> &'a Value<'a> {
    match value {
        Value::Value(inner) => unwrap(inner),
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use zbus::zvariant::StructureBuilder;

    use super::*;

    fn rgb(r: f64, g: f64, b: f64) -> Value<'static> {
        Value::Structure(StructureBuilder::new().add_field(r).add_field(g).add_field(b).build().unwrap())
    }

    #[test]
    fn reads_the_accent_and_contrast() {
        let mut look = SystemLook::default();
        assert!(apply(&mut look, "accent-color", &Value::Value(Box::new(rgb(0.0, 0.5, 1.0)))));
        assert_eq!(look.accent, Some(Accent::single(Color(0x0080_ffff))));
        assert!(apply(&mut look, "contrast", &Value::U32(1)));
        assert!(look.contrast);
        assert!(!apply(&mut look, "color-scheme", &Value::U32(1)));
    }

    #[test]
    fn an_unset_accent_is_none() {
        let mut look = SystemLook { accent: Some(Accent::single(Color(0x0080_ffff))), ..SystemLook::default() };
        apply(&mut look, "accent-color", &rgb(-1.0, -1.0, -1.0));
        assert_eq!(look.accent, None);
    }
}
