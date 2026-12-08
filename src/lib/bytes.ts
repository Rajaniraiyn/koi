import { convertUint8ArrayToBase64 } from "@ai-sdk/provider-utils";

/** Current NSH runtimes encode the bytes directly. Older browsers use the SDK encoder. */
export function base64(bytes: Uint8Array) {
  return typeof bytes.toBase64 === "function" ? bytes.toBase64() : convertUint8ArrayToBase64(bytes);
}
