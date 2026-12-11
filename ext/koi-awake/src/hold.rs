//! One thread owns the hold: the guard lives and dies there, whichever thread asks.

use std::sync::{Mutex, OnceLock, mpsc};
use std::thread;

static HOLDER: OnceLock<Mutex<mpsc::Sender<bool>>> = OnceLock::new();

pub(crate) fn set(on: bool) {
    let holder = HOLDER.get_or_init(|| {
        let (sender, receiver) = mpsc::channel::<bool>();
        thread::Builder::new()
            .name("koi-awake".into())
            .spawn(move || {
                let mut hold = None;
                // Each message is the wanted state; the hold is taken once and dropped when released (or the app ends).
                while let Ok(on) = receiver.recv() {
                    match (on, hold.is_some()) {
                        (true, false) => hold = caffeinate::Request::default().acquire().ok(),
                        (false, true) => hold = None,
                        _ => {}
                    }
                }
            })
            .ok();
        Mutex::new(sender)
    });
    if let Ok(sender) = holder.lock() {
        let _ = sender.send(on);
    }
}
