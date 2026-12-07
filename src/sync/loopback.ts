// An in-memory pair of channels, for tests and previews: asynchronous like a socket, but nothing in between.
import type { Channel } from "./rpc";

/** Two channels joined to each other. */
export function loopback(): [Channel, Channel] {
  const make = () => ({ message: new Set<(text: string) => void>(), close: new Set<() => void>() });
  const [a, b] = [make(), make()];
  const end = (self: typeof a, other: typeof a): Channel => ({
    send: (text) => queueMicrotask(() => other.message.forEach((listener) => listener(text))),
    onMessage: (listener) => void self.message.add(listener),
    onClose: (listener) => void self.close.add(listener),
    close: () => queueMicrotask(() => [...a.close, ...b.close].forEach((listener) => listener())),
  });
  return [end(a, b), end(b, a)];
}
