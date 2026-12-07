/** The code another Koi pairs with this one by: where this machine is, the code to enter and when it stops working (ms since the epoch). */
export type Pairing = { address: string; code: string; expires: number };
/** A host's current pairing code and who watches it change. */
export type PairingFeed = { current(): Pairing | undefined; observe(listener: () => void): () => void };
