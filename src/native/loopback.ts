// The HTTP endpoint a session hosts for its agent on this machine's loopback (`koi-lan`'s `LoopbackServer`: 127.0.0.1,
// a free port). Every native module is reached through `src/native/`.
import { type HttpRequest, LoopbackServer } from "koi-lan";

/** A request to the endpoint; `respond` with its `id` answers it. */
export type LoopbackRequest = HttpRequest;

/** What a session needs of the endpoint, so a test can stand in for it. */
export type Loopback = Pick<LoopbackServer, "port" | "next" | "respond" | "dispose">;

export const loopbackServer = (): Loopback => new LoopbackServer();
