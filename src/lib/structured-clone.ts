/**
 * nsh does not provide `structuredClone`, which the AI SDK (`readUIMessageStream`) and the ACP SDK clone with. What they
 * clone is JSON, so a JSON round trip is the clone. Where one is already provided, it stays.
 */
export function provideStructuredClone() {
  if (Reflect.has(globalThis, "structuredClone")) return;
  Reflect.set(globalThis, "structuredClone", <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value))));
}
