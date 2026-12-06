-- Nothing to download as the tool itself: post_install.lua lays out the SDK's pieces.
function PLUGIN:PreInstall(ctx)
    return { version = ctx.version }
end
