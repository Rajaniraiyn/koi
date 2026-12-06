// A `Channel` over nsh's WebSocket client: how a device reaches a paired host.
import { connect } from "websocket";
import type { Channel } from "./rpc";

export async function openChannel(url: string): Promise<Channel> {
  const socket = await connect(url);
  const messages = new Set<(text: string) => void>();
  const closes = new Set<() => void>();
  (async () => {
    try {
      for (let data; (data = await socket.read()) !== null; ) {
        const text = typeof data === "string" ? data : new TextDecoder().decode(data);
        messages.forEach((listener) => listener(text));
      }
    } finally {
      closes.forEach((listener) => listener());
    }
  })();
  return {
    send: (text) => void socket.write(text),
    onMessage: (listener) => void messages.add(listener),
    onClose: (listener) => void closes.add(listener),
    close: () => void socket.close(),
  };
}
