// A host over any text channel: `serve` exposes it to paired devices, `connect` mirrors it as a `Host`.
export { connect, type Mirror, OfflineError } from "./connect";
export { answeredByAnother, anotherKoi, mismatched, protocolVersion, refusal, refused } from "./protocol";
export type { Channel } from "./rpc";
export { type Admit, serve, type ServeOptions } from "./serve";
