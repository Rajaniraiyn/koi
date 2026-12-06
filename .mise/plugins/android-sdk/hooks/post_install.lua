-- Google's archives, each unpacked where an SDK keeps it: platform-tools/, build-tools/<release>/,
-- platforms/android-<level>/ and ndk/<release>/ (each archive's own top folder names its release).
local defaults = { platform = "35_r02", build_tools = "r37", platform_tools = "r37.0.3", ndk = "r30" }
local names = {
    linux = { tools = "linux", sdk = "linux", ndk = "linux" },
    darwin = { tools = "darwin", sdk = "macosx", ndk = "darwin" },
    windows = { tools = "win", sdk = "windows", ndk = "windows" },
}

function PLUGIN:PostInstall(ctx)
    local http = require("http")
    local archiver = require("archiver")
    local file = require("file")
    local os_name = names[RUNTIME.osType] or error("No Android SDK for " .. RUNTIME.osType)
    local option = function(key)
        return ctx.options[key] or defaults[key]
    end
    local base = "https://dl.google.com/android/repository/"
    local pieces = {
        { "platform-tools_" .. option("platform_tools") .. "-" .. os_name.tools .. ".zip", "" },
        { "build-tools_" .. option("build_tools") .. "_" .. os_name.sdk .. ".zip", "build-tools" },
        { "platform-" .. option("platform") .. ".zip", "platforms" },
        { "android-ndk-" .. option("ndk") .. "-" .. os_name.ndk .. ".zip", "ndk" },
    }
    for _, piece in ipairs(pieces) do
        local archive = file.join_path(ctx.rootPath, piece[1])
        local err = http.download_file({ url = base .. piece[1] }, archive)
        if err then
            error("Could not download " .. piece[1] .. ": " .. err)
        end
        archiver.decompress(archive, piece[2] == "" and ctx.rootPath or file.join_path(ctx.rootPath, piece[2]))
        os.remove(archive)
    end
end
