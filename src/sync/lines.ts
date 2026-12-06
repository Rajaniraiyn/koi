// A `Channel` over a byte stream, one JSON message per line (JSON never holds a raw newline), e.g. `ssh -W` to a far koi-lan.
import type { ChildStream } from "../native/child";
import type { Channel } from "./rpc";

/** What a line-mode stream says first, so koi-lan speaks lines to it rather than WebSocket. */
export const greeting = "KOI/1";

/** `stream` as a channel: each line it prints is a message, each message sent is a line; it closes when the stream ends. */
export function linesChannel(stream: ChildStream): Channel {
  const messages = new Set<(text: string) => void>();
  const closes = new Set<() => void>();
  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    closes.forEach((listener) => listener());
  };
  stream.onLine("stdout", (line) => void (closed || messages.forEach((listener) => listener(line))));
  stream.onExit(finish);
  stream.write(`${greeting}\n`);
  return {
    send(text) {
      if (closed) throw new Error("The connection is closed");
      stream.write(`${text}\n`);
    },
    onMessage: (listener) => void messages.add(listener),
    onClose: (listener) => void closes.add(listener),
    close() {
      stream.end();
      stream.kill();
      finish();
    },
  };
}
