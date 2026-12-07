/** `bytes` as base64 (nsh has no `Buffer`-free encoder for it; `btoa` takes a binary string, built in chunks the spread allows). */
export function base64(bytes: Uint8Array) {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}
