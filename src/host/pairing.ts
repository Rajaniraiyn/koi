/** The code another Koi pairs with this one by: where this machine is, the code to enter and when it stops working (ms since the epoch). */
export type Pairing = { address: string; code: string; expires: number };
/** A host's current pairing code and who watches it change. */
export type PairingFeed = { current(): Pairing | undefined; observe(listener: () => void): () => void };

type PairingLink = Pick<Pairing, "address" | "code">;

export const pairUrl = ({ address, code }: PairingLink) =>
  `koi://pair?address=${encodeURIComponent(address)}&code=${encodeURIComponent(code)}`;

/** Reads a pairing QR link from the system or from text pasted into the form. */
export function parsePairingLink(value: string): PairingLink | undefined {
  const url = URL.parse(value.trim());
  if (url?.protocol !== "koi:" || url.host !== "pair" || url.username || url.password || url.hash) return;
  if (url.pathname && url.pathname !== "/") return;
  const address = url.searchParams.get("address");
  const code = url.searchParams.get("code");
  if (!address || !code || !/^\d{6}$/.test(code)) return;

  const port = /^[^\s/?#@\\]+:(\d+)$/.exec(address)?.[1];
  if (!port || Number(port) === 0 || !URL.parse(`ws://${address}`)) return;
  return { address, code };
}
