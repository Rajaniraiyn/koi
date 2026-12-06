// `cfg(desktop)`: the platforms with shells and pseudo-terminals to run them in.
fn main() {
    println!("cargo::rustc-check-cfg=cfg(desktop)");
    if matches!(std::env::var("CARGO_CFG_TARGET_OS").as_deref(), Ok("macos" | "linux" | "windows")) {
        println!("cargo::rustc-cfg=desktop");
    }
}
