import type { ChatStatus } from "ai";

/** Whether a turn is under way: a prompt sent and not yet answered, or a reply streaming. */
export const busy = (status: ChatStatus) => status === "submitted" || status === "streaming";
