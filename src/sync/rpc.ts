// One framing for both ends of a connection: calls (an id, a name, arguments), their replies (the same id, a result
// or an error) and events (what the answering end tells unasked). `answer` is the end that runs the calls, `caller`
// the end that makes them; both read and write the same `Frame`s, parsed in one place (`decode`).
import { z } from "zod";
import { messageOf } from "../lib/errors";

/** One connection: text in both directions. */
export type Channel = {
  send(text: string): void;
  onMessage(listener: (text: string) => void): void;
  onClose(listener: () => void): void;
  close(): void;
};

/** What an end answers: calls by name. */
export type Calls = Record<string, (...args: never[]) => Promise<unknown>>;

const call = z.object({ id: z.number(), call: z.string(), args: z.array(z.unknown()) });
// A reply's result is whatever the answering end's call returned: its type is the call's, known by the caller.
const reply = z.object({ id: z.number(), result: z.any().optional(), error: z.string().optional() });
type Reply = z.infer<typeof reply>;

type Decoded<E> = { call: z.infer<typeof call> } | { reply: Reply } | { event: E };

/** Everything on the wire, parsed once, here. An event is the answering end's own type: trusted like a call's result. */
function decode<E>(text: string): Decoded<E> | undefined {
  try {
    const json: unknown = JSON.parse(text);
    const asCall = call.safeParse(json);
    if (asCall.success) return { call: asCall.data };
    const asReply = reply.safeParse(json);
    if (asReply.success) return { reply: asReply.data };
    const asEvent = z.custom<E>((value) => typeof value === "object" && value !== null && "event" in value).safeParse(json);
    return asEvent.success ? { event: asEvent.data } : undefined;
  } catch {
    return undefined; // not a frame of ours: ignored
  }
}

/**
 * Answers `channel`'s calls with `handlers` (only those `names` has: the rest of an object may be a host's own).
 * `guard` may refuse a call (throw); `failed` hears of a call that failed, once its reply is sent. Returns how to tell
 * the other end an event: a send that fails (a closing socket) loses that event only.
 */
export function answer<C extends Calls, E>(
  channel: Channel,
  handlers: C,
  names: Record<keyof C, true>,
  { guard, failed }: { guard?(name: string): void; failed?(name: string): void } = {},
) {
  const send = (message: Reply | E) => {
    try {
      channel.send(JSON.stringify(message));
    } catch (error) {
      console.error("Could not send to a device:", messageOf(error));
    }
  };
  channel.onMessage(async (text) => {
    const message = decode<E>(text);
    if (!message || !("call" in message)) return;
    const { id, call: name, args } = message.call;
    try {
      guard?.(name);
      if (!Object.hasOwn(names, name)) throw new Error(`Unknown call ${name}`);
      send({ id, result: await Reflect.apply(handlers[name], handlers, args) });
    } catch (error) {
      send({ id, error: messageOf(error) });
      failed?.(name);
    }
  });
  return send;
}

/**
 * Makes calls on `channel`, `onEvent` hearing what the other end tells. `remote` is the other end's calls (`names`) as
 * methods; `call` makes one by name, for a caller that waits first. A call sent when the channel closes fails with
 * `lost()`: it may have reached the other end or not, so it is not run twice.
 */
export function caller<C extends Calls, E>(channel: Channel, names: Record<keyof C, true>, onEvent: (event: E) => void, lost: () => string) {
  let next = 0;
  const pending = new Map<number, (reply: Reply) => void>();
  channel.onMessage((text) => {
    const message = decode<E>(text);
    if (!message || "call" in message) return;
    if ("event" in message) onEvent(message.event);
    else pending.get(message.reply.id)?.(message.reply);
  });
  channel.onClose(() => {
    const error = lost();
    for (const [id, settle] of pending) settle({ id, error });
    pending.clear();
  });
  const call = (name: string, args: readonly unknown[]) =>
    new Promise<unknown>((resolve, reject) => {
      const id = next++;
      pending.set(id, (reply) => {
        pending.delete(id);
        if (reply.error === undefined) resolve(reply.result);
        else reject(new Error(reply.error));
      });
      // An optional argument left out stays out: JSON would send it as `null`, which no default takes.
      channel.send(JSON.stringify({ id, call: name, args: args.slice(0, args.findLastIndex((arg) => arg !== undefined) + 1) }));
    });
  return { remote: methods<C>(names, call), call };
}

/** `names`' calls as the methods of one object, each made by `invoke`. */
export function methods<C extends Calls>(names: Record<keyof C, true>, invoke: (name: string, args: unknown[]) => Promise<unknown>): C;
// The one place a table of names becomes the calls' type: the table is checked against it where it is written.
export function methods(names: Record<string, true>, invoke: (name: string, args: unknown[]) => Promise<unknown>): Calls {
  return Object.fromEntries(Object.keys(names).map((name) => [name, (...args: never[]) => invoke(name, args)]));
}

/** Two channels joined to each other, for tests and for a host in the same app. */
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
