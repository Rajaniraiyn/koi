// A host over any text channel. A desktop serves its host to paired devices (`serve`); a device mirrors it as a `Host`
// of its own (`connect`): the same lists, the same actions (sent as calls), and each chat an AI SDK chat of its own,
// which resumes the host's: its messages, then its running turn's chunks, replayed and followed. A terminal the device
// shows is followed the same way: its kept output, then what it writes, as `terminal` events; reconnected, from where it
// left off. Both ends speak one framing (`rpc.ts`) of the calls and events `protocol.ts` names.
export { connect, type Mirror } from "./connect";
export { OfflineError } from "./connection";
export { type Pairing, type PairingFeed, refusal, refused } from "./protocol";
export { type Channel, loopback } from "./rpc";
export { type Admit, serve, type ServeOptions } from "./serve";
