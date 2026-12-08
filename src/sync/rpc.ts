// One framing for both ends: calls, replies and unasked events. `answer` runs calls, `caller` makes them.
import { z } from "zod";
import { messageOf } from "../lib/errors";
import { parseJson } from "../lib/json";

export type Channel = {
  send(text: string): void | Promise<void>;
  onMessage(listener: (text: string) => void): void;
  onClose(listener: () => void): void;
  close(): void;
};

export type Calls = Record<string, (...args: never[]) => Promise<unknown>>;

const call = z.object({ id: z.number(), call: z.string(), args: z.array(z.unknown()) });
// `result` is typed by the call, which only the caller knows.
const reply = z.object({ id: z.number(), result: z.any().optional(), error: z.string().optional() });
type Reply = z.infer<typeof reply>;

type Decoded<E> = { call: z.infer<typeof call> } | { reply: Reply } | { event: E };

/** Events are trusted to be the answering end's type, like a call's result. */
function decode<E>(text: string): Decoded<E> | undefined {
  const json = parseJson(text);
  if (!json || typeof json !== "object") return;
  if ("call" in json) {
    const decoded = call.safeParse(json);
    if (decoded.success) return { call: decoded.data };
  } else if ("event" in json && typeof json.event === "string") {
    return { event: json as E };
  } else if ("id" in json) {
    const decoded = reply.safeParse(json);
    if (decoded.success) return { reply: decoded.data };
  }
}

/**
 * Answers `channel`'s calls with the `handlers` that `names` lists. `guard` may refuse a call by throwing; `failed`
 * hears of a failed call after its reply is sent. The returned event writer reports whether the channel accepted the write.
 */
export function answer<C extends Calls, E>(
  channel: Channel,
  handlers: C,
  names: Record<keyof C, true>,
  { guard, failed, close = () => channel.close() }: { guard?(name: string): void; failed?(name: string): void; close?(): void } = {},
) {
  const writeFailed = (error: unknown) => {
    console.error("Could not send to a device:", messageOf(error));
    return false;
  };
  const send = (message: Reply | E) => {
    try {
      const writing = channel.send(JSON.stringify(message));
      return writing ? writing.then(() => true, writeFailed) : true;
    } catch (error) {
      return writeFailed(error);
    }
  };
  channel.onMessage(async (text) => {
    const message = decode<E>(text);
    if (!message || !("call" in message)) return;
    const { id, call: name, args } = message.call;
    let response: Reply;
    try {
      guard?.(name);
      if (!Object.hasOwn(names, name)) throw new Error(`Unknown call ${name}`);
      response = { id, result: await Reflect.apply(handlers[name], handlers, args) };
    } catch (error) {
      response = { id, error: messageOf(error) };
    }
    const writing = send(response);
    const sent = typeof writing === "boolean" ? writing : await writing;
    if (!sent) close(); // The peer is waiting for this reply.
    else if (response.error !== undefined) failed?.(name);
  });
  return (event: E) => send(event);
}

/**
 * Makes calls on `channel`; `onEvent` hears the other end's events. `remote` has its calls as methods, `call` makes one
 * by name. A pending call fails with `lost()` when the channel closes, and is not retried: it may have run.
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
  function call<K extends keyof C & string>(name: K, args: Parameters<C[K]>, signal?: AbortSignal): ReturnType<C[K]>;
  function call(name: string, args: readonly unknown[], signal?: AbortSignal): Promise<unknown>;
  function call(name: string, args: readonly unknown[], signal?: AbortSignal) {
    return new Promise<unknown>((resolve, reject) => {
      const id = next++;
      const done = () => {
        pending.delete(id);
        signal?.removeEventListener("abort", abort);
      };
      const abort = () => {
        done();
        reject(new Error("Call cancelled"));
      };
      if (signal?.aborted) return abort();
      signal?.addEventListener("abort", abort, { once: true });
      pending.set(id, (reply) => {
        done();
        if (reply.error === undefined) resolve(reply.result);
        else reject(new Error(reply.error));
      });
      const writeFailed = (error: unknown) => {
        if (!pending.has(id)) return;
        done();
        reject(error);
      };
      // An optional argument left out stays out: JSON would send it as `null`, which no default takes.
      try {
        void channel.send(JSON.stringify({ id, call: name, args: args.slice(0, args.findLastIndex((arg) => arg !== undefined) + 1) }))?.catch(writeFailed);
      } catch (error) {
        writeFailed(error);
      }
    });
  }
  return { remote: methods<C>(names, call), call };
}

export function methods<C extends Calls>(names: Record<keyof C, true>, invoke: (name: string, args: unknown[]) => Promise<unknown>): C;
// The one place a names table becomes the calls' type.
export function methods(names: Record<string, true>, invoke: (name: string, args: unknown[]) => Promise<unknown>): Calls {
  return Object.fromEntries(Object.keys(names).map((name) => [name, (...args: never[]) => invoke(name, args)]));
}
