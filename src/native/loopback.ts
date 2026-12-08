// The HTTP endpoint a session hosts for its agent on this machine's loopback (`koi-lan`'s `LoopbackServer`: 127.0.0.1,
// a free port). Every native module is reached through `src/native/`.
import * as lan from "koi-lan";

/** A request to the endpoint; `respond` with its `id` answers it. */
export type LoopbackRequest = { id: number; method: string; path: string; authorization?: string | null; body: string };

export type Loopback = {
  readonly port: number;
  /** The next request, or none once the server stopped. */
  next(): Promise<LoopbackRequest | null | undefined>;
  respond(id: number, status: number, contentType: string, body: string): void;
  /** Stops listening and hangs up every connection. */
  dispose(): void;
};

// TODO(native-types): `nsh` writes the module's declarations (`.nsh/rust/description.json`, `.nsh/types/koi-lan.d.ts`) in a
// run of its development host, and a headless `nsh test` / `nsh check` keeps the ones of the last such run, so a class
// added to `koi-lan` is missing from them until then: reached by name, not imported. Replace with
// `export { LoopbackServer } from "koi-lan"` (and `new LoopbackServer()` below) once they list it.
export function loopbackServer(): Loopback {
  const Server: unknown = Reflect.get(lan, "LoopbackServer");
  if (typeof Server !== "function") throw new Error("This build of Koi has no loopback server.");
  return Reflect.construct(Server, []);
}
