// NSH workaround: `structuredClone` missing from the runtime.
// Ledger: "`structuredClone` missing from the runtime" (nsh-upstream.md). Upstream: #5060, closed 2026-12-10, declined:
// the maintainers will not add a built-in global and point at a polyfill. Permanent, unless NSH adds the global anyway:
// then delete this file and its two calls (`acp-connection.ts`, `chat-state.ts`) and the `@ungap/structured-clone` dependency.
import structuredClone from "@ungap/structured-clone";

/**
 * nsh does not provide `structuredClone`, which the AI SDK (`readUIMessageStream`) and the ACP SDK clone with.
 * `@ungap/structured-clone` follows the spec (`Date`, `Map`, `Set`, typed arrays, cycles). Where one is already
 * provided, it stays.
 */
export function provideStructuredClone() {
  if (Reflect.has(globalThis, "structuredClone")) return;
  Reflect.set(globalThis, "structuredClone", structuredClone);
}
