// Where what the user must answer (an agent's question, a tool's approval) waits while the conversation scrolls on:
// - `pinned`: a card stack over the composer, in its tray (`pending.tsx`); the composer stays under it, usable.
// - `replace`: the front item takes the composer's place; the composer stays mounted, hidden, and comes back as it was.
import { z } from "zod";
import { persisted } from "../lib/persisted";

export const pendingModes = ["pinned", "replace"] as const;
export type PendingMode = (typeof pendingModes)[number];

export const pendingMode = persisted<PendingMode>("pendingMode", "pinned", z.enum(pendingModes).catch("pinned"));
