//! Windows: the accent palette (Settings › Personalization › Colors), whose "dark 1" and "light 2" shades Windows 11's
//! own accent buttons take on light and dark backgrounds (as nsh's dialogs do); a contrast theme (`SPI_GETHIGHCONTRAST`);
//! transparency effects (`Themes\Personalize` `EnableTransparency`). A thread waits on change notifications of the
//! registry keys that hold them and reads them again.

use nsh_core::Color;
use windows::{
    Win32::{
        Foundation::{CloseHandle, ERROR_SUCCESS, HANDLE, WAIT_OBJECT_0},
        System::{
            Registry::{
                HKEY, HKEY_CURRENT_USER, KEY_NOTIFY, REG_NOTIFY_CHANGE_LAST_SET, RRF_RT_REG_BINARY, RRF_RT_REG_DWORD, RegCloseKey, RegGetValueW,
                RegNotifyChangeKeyValue, RegOpenKeyExW,
            },
            Threading::{CreateEventW, INFINITE, WaitForMultipleObjects},
        },
        UI::{
            Accessibility::{HCF_HIGHCONTRASTON, HIGHCONTRASTW},
            WindowsAndMessaging::{SPI_GETHIGHCONTRAST, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, SystemParametersInfoW},
        },
    },
    core::{PCWSTR, w},
};

use crate::{Accent, SystemLook};

const ACCENT: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Accent");
const PERSONALIZE: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize");
const HIGH_CONTRAST: PCWSTR = w!("Control Panel\\Accessibility\\HighContrast");

pub(crate) fn follow(publish: fn(SystemLook)) {
    let _ = std::thread::Builder::new().name("koi-appearance".into()).spawn(move || {
        publish(read());
        watch(publish);
    });
}

fn read() -> SystemLook {
    SystemLook { accent: accent(), contrast: high_contrast(), reduce_transparency: dword(PERSONALIZE, w!("EnableTransparency")) == Some(0) }
}

/// Waits for a change under any of the keys, then reads them all again; returns when the keys cannot be watched.
fn watch(publish: fn(SystemLook)) {
    let keys: Vec<HKEY> = [ACCENT, PERSONALIZE, HIGH_CONTRAST].into_iter().filter_map(open).collect();
    // SAFETY: auto-reset events with no name, closed below.
    let events: Vec<HANDLE> = keys.iter().filter_map(|_| unsafe { CreateEventW(None, false, false, PCWSTR::null()) }.ok()).collect();
    if !keys.is_empty() && events.len() == keys.len() {
        loop {
            // A notification fires once: each wait asks for the next.
            // SAFETY: open keys and live events.
            let armed = keys
                .iter()
                .zip(&events)
                .all(|(key, event)| unsafe { RegNotifyChangeKeyValue(*key, true, REG_NOTIFY_CHANGE_LAST_SET, Some(*event), true) } == ERROR_SUCCESS);
            // SAFETY: live events.
            if !armed || unsafe { WaitForMultipleObjects(&events, false, INFINITE) }.0 >= WAIT_OBJECT_0.0 + events.len() as u32 {
                break;
            }
            publish(read());
        }
    }
    // SAFETY: each opened above, closed once.
    unsafe {
        for event in events {
            let _ = CloseHandle(event);
        }
        for key in keys {
            let _ = RegCloseKey(key);
        }
    }
}

fn open(path: PCWSTR) -> Option<HKEY> {
    let mut key = HKEY::default();
    // SAFETY: an out key for a path under the user's hive.
    (unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, path, None, KEY_NOTIFY, &mut key) } == ERROR_SUCCESS).then_some(key)
}

/// The palette's shades for light and dark backgrounds: eight RGBX colors, light 3 to dark 3.
fn accent() -> Option<Accent> {
    let mut palette = [0u8; 32];
    let mut size = palette.len() as u32;
    // SAFETY: a binary out value of the size given.
    let read =
        unsafe { RegGetValueW(HKEY_CURRENT_USER, ACCENT, w!("AccentPalette"), RRF_RT_REG_BINARY, None, Some(palette.as_mut_ptr().cast()), Some(&mut size)) };
    (read == ERROR_SUCCESS && size >= 24).then(|| shades(&palette))
}

fn shades(palette: &[u8]) -> Accent {
    let at = |i: usize| Color::rgba(palette[i * 4], palette[i * 4 + 1], palette[i * 4 + 2], 255);
    Accent { light: at(4), dark: at(1) }
}

fn dword(path: PCWSTR, name: PCWSTR) -> Option<u32> {
    let mut value = 0u32;
    let mut size = size_of::<u32>() as u32;
    // SAFETY: a DWORD out value of its size.
    let read = unsafe { RegGetValueW(HKEY_CURRENT_USER, path, name, RRF_RT_REG_DWORD, None, Some((&raw mut value).cast()), Some(&mut size)) };
    (read == ERROR_SUCCESS).then_some(value)
}

fn high_contrast() -> bool {
    let mut contrast = HIGHCONTRASTW { cbSize: size_of::<HIGHCONTRASTW>() as u32, ..Default::default() };
    // SAFETY: the structure the action fills, its size set.
    let read = unsafe { SystemParametersInfoW(SPI_GETHIGHCONTRAST, contrast.cbSize, Some((&raw mut contrast).cast()), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)) };
    read.is_ok() && contrast.dwFlags.contains(HCF_HIGHCONTRASTON)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_dark_1_on_light_and_light_2_on_dark() {
        let mut palette = [0u8; 32];
        palette[4..8].copy_from_slice(&[0x99, 0xeb, 0xff, 0]);
        palette[16..20].copy_from_slice(&[0x00, 0x5a, 0x9e, 0]);
        assert_eq!(shades(&palette), Accent { light: Color(0x005a_9eff), dark: Color(0x99eb_ffff) });
    }
}
