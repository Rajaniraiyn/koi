import structuredClone from "@ungap/structured-clone";

/**
 * nsh does not provide `structuredClone` (and will not: longbridge/nsh#5060), which the AI SDK (`readUIMessageStream`) and
 * the ACP SDK clone with. `@ungap/structured-clone` follows the spec (`Date`, `Map`, `Set`, typed arrays, cycles). Where
 * one is already provided, it stays.
 */
export function provideStructuredClone() {
  if (Reflect.has(globalThis, "structuredClone")) return;
  Reflect.set(globalThis, "structuredClone", structuredClone);
}
