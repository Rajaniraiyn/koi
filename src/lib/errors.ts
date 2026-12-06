// An error's message, whatever was thrown: what the UI shows and the host sends a device.
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
