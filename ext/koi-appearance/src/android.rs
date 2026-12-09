//! Android 12 (API 31) and later: Material You's accent, the system palette the wallpaper or the user picks
//! (`system_accent1_*`), in the tones Material 3's dynamic color gives the primary role: 600 on light backgrounds, 200
//! on dark. Android tells a running app of a new palette only by recreating its activity, so it is read each time the
//! app comes to the front (`lib.rs`), the first time included. Earlier versions have no accent. Android has no settings
//! for contrast or transparency an app can read.

use jni::{
    JNIEnv, JavaVM,
    objects::{JObject, JValue},
};
use nsh_core::Color;

use crate::{Accent, SystemLook};

/// Material You's palette arrived in Android 12.
const DYNAMIC_COLOR: i32 = 31;

pub(crate) fn follow(_publish: fn(SystemLook)) {}

pub(crate) fn read() -> SystemLook {
    SystemLook { accent: accent(), ..SystemLook::default() }
}

fn accent() -> Option<Accent> {
    let context = ndk_context::android_context();
    // SAFETY: the VM and the application context nsh's Android platform sets for the life of the process.
    let vm = unsafe { JavaVM::from_raw(context.vm().cast()) }.ok()?;
    let mut env = vm.attach_current_thread().ok()?;
    let app = unsafe { JObject::from_raw(context.context().cast()) };
    let read = |env: &mut JNIEnv| -> jni::errors::Result<Option<Accent>> {
        if env.get_static_field("android/os/Build$VERSION", "SDK_INT", "I")?.i()? < DYNAMIC_COLOR {
            return Ok(None);
        }
        let resources = env.call_method(&app, "getResources", "()Landroid/content/res/Resources;", &[])?.l()?;
        let mut tone = |name: &str| -> jni::errors::Result<Color> {
            let id = env.get_static_field("android/R$color", name, "I")?.i()?;
            let argb = env
                .call_method(&resources, "getColor", "(ILandroid/content/res/Resources$Theme;)I", &[JValue::Int(id), JValue::Object(&JObject::null())])?
                .i()?;
            Ok(Color(((argb as u32) << 8) | 0xff))
        };
        Ok(Some(Accent { light: tone("system_accent1_600")?, dark: tone("system_accent1_200")? }))
    };
    read(&mut env).unwrap_or_else(|_| {
        // A Java exception left pending would fail the thread's next call.
        let _ = env.exception_clear();
        None
    })
}
