// What every preview app starts from: a machine over the echo harnesses (or others), with the app's theme installed, as
// `app.tsx` has it. Never a real agent.
import "./app/theme";
import { echoHarnesses } from "./harness/echo";
import { createHost, type Harnesses } from "./host";
import type { System } from "./host/system";

/** A machine named `name`, its agents `harnesses` (the echo's), its system (this one's) `system`. */
export function previewHost({ name = "preview", harnesses = echoHarnesses, system }: { name?: string; harnesses?: Harnesses; system?: System } = {}) {
  return createHost(name, name, harnesses, system);
}
