// A host over any text channel: `serve` exposes it to paired devices, `connect` mirrors it as a `Host`.
export { connect, type Mirror } from "./connect";
export { OfflineError } from "./connection";
export { type Pairing, type PairingFeed, refusal, refused } from "./protocol";
export { type Channel, loopback } from "./rpc";
export { type Admit, serve, type ServeOptions } from "./serve";
