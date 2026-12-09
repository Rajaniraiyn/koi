//! Android: the process's `AudioManager` (NSH's android docs, "The JavaVM and Context from Rust"), found once.

use std::sync::OnceLock;

use jni::{
    JNIEnv, JavaVM,
    objects::{GlobalRef, JObject},
};

use crate::TrackpadPattern;

/// `AudioManager.FX_KEY_CLICK`.
const FX_KEY_CLICK: i32 = 0;

static AUDIO: OnceLock<Option<GlobalRef>> = OnceLock::new();

pub(crate) fn click() {
    let context = ndk_context::android_context();
    // SAFETY: the VM lives as long as the process.
    let Ok(vm) = (unsafe { JavaVM::from_raw(context.vm().cast()) }) else { return };
    // The engine's thread stays attached: a click comes with every press.
    let Ok(mut env) = vm.attach_current_thread_permanently() else { return };
    let audio = AUDIO.get_or_init(|| {
        // SAFETY: a global reference NSH keeps for the life of the process.
        let application = unsafe { JObject::from_raw(context.context().cast()) };
        manager(&mut env, &application).ok()
    });
    if let Some(audio) = audio
        && env.call_method(audio, "playSoundEffect", "(I)V", &[FX_KEY_CLICK.into()]).is_err()
    {
        let _ = env.exception_clear();
    }
}

/// Android's trackpads have no haptics of their own; a phone's are NSH's `Haptics`.
pub(crate) fn trackpad(_pattern: TrackpadPattern) {}

fn manager(env: &mut JNIEnv, application: &JObject) -> jni::errors::Result<GlobalRef> {
    let name = env.new_string("audio")?;
    let found = env.call_method(application, "getSystemService", "(Ljava/lang/String;)Ljava/lang/Object;", &[(&name).into()]);
    let audio = match found.and_then(|value| value.l()) {
        Ok(audio) if !audio.is_null() => audio,
        Ok(_) => return Err(jni::errors::Error::NullPtr("getSystemService(\"audio\")")),
        Err(error) => {
            let _ = env.exception_clear();
            return Err(error);
        }
    };
    env.new_global_ref(audio)
}
