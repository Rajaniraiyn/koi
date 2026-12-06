// A `Channel` over any byte stream, a message per line: how a device reaches a Koi that is not on its network but at
// the end of a stream. Today that is `ssh -W` to the far machine's koi-lan (src/ssh's `SshLink.stream`); later a
// headless `koi serve --stdio`, or Bluetooth. The stream opens with koi-lan's line-mode greeting (`KOI/1`), then
// carries one message per line both ways: the messages are JSON, which never holds a raw newline.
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
