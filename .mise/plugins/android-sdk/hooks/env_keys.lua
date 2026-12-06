-- bindgen's libclang: the NDK's, which nsh looks for only in its toolchain's bin/ (r27+ keep it in lib/).
local hosts = { linux = "linux-x86_64", darwin = "darwin-x86_64", windows = "windows-x86_64" }

function PLUGIN:EnvKeys(ctx)
    local file = require("file")
    local ndk = file.join_path(ctx.path, "ndk", "android-ndk-" .. (ctx.options.ndk or "r30"))
    return {
        { key = "ANDROID_HOME", value = ctx.path },
        { key = "PATH", value = file.join_path(ctx.path, "platform-tools") },
        { key = "LIBCLANG_PATH", value = file.join_path(ndk, "toolchains", "llvm", "prebuilt", hosts[RUNTIME.osType], "lib") },
    }
end
