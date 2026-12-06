function PLUGIN:EnvKeys(ctx)
    local file = require("file")
    return {
        { key = "ANDROID_HOME", value = ctx.path },
        { key = "PATH", value = file.join_path(ctx.path, "platform-tools") },
    }
end
