import { effect, signal, Storage } from "nsh";
import { expect, test } from "nsh/test";
import { z } from "zod";
import { type Cached, defineQueries, type Fetching, invalidate, query, revalidate } from "./query";

const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A fetcher answered by the test: each call waits for `answer` or `fail`. */
function asked<T>() {
  const calls: { args: unknown[]; info: Fetching; answer(value: T): void; fail(error: unknown): void }[] = [];
  const fetch = (info: Fetching, ...args: unknown[]) =>
    new Promise<T>((answer, fail) => void calls.push({ args, info, answer, fail }));
  return { calls, fetch, last: () => calls[calls.length - 1] };
}

/** Reads `read()` as a component would: under an owner that `unmount` takes away. */
function mounted<T>(read: () => Cached<T>): { cached: Cached<T>; unmount(): void } {
  const alive = signal(true);
  const got: Cached<T>[] = [];
  effect(() => {
    if (alive()) got.push(read());
  });
  const [cached] = got;
  if (!cached) throw new Error("nothing read");
  return { cached, unmount: () => alive.set(false) };
}

const host = (id: string) => ({ id, connected: signal(true) });

test("one fetch per key at a time, shared by loads and readers", async () => {
  const source = asked<string>();
  const greeting = query((info, name: string) => source.fetch(info, name));
  const [first, second] = [greeting.load("koi"), greeting.load("koi")];
  const reader = mounted(() => greeting("koi"));
  expect(source.calls.length).toBe(1);
  source.last()?.answer("hi koi");
  expect(await first).toBe("hi koi");
  expect(await second).toBe("hi koi");
  expect(reader.cached()).toBe("hi koi");
  // A fresh answer is the cached one: no new fetch.
  const quick = query((info, name: string) => source.fetch(info, name), { stale: Infinity });
  const loading = quick.load("a");
  source.last()?.answer("A");
  await loading;
  expect(await quick.load("a")).toBe("A");
  expect(source.calls.length).toBe(2);
  reader.unmount();
});

test("two readers share one entry: one fetch, one value, a mutation seen by both", async () => {
  const source = asked<number[]>();
  const models = query((info, machine: { id: string }) => source.fetch(info, machine.id), { stale: Infinity });
  const desk = host("desk");
  const [one, two] = [mounted(() => models(desk)), mounted(() => models(desk))];
  expect(source.calls.length).toBe(1);
  expect(one.cached.loading()).toBe(true);
  source.last()?.answer([1, 2]);
  await settled();
  expect(one.cached()).toEqual([1, 2]);
  expect(two.cached()).toEqual([1, 2]);
  expect(two.cached.loading()).toBe(false);
  one.cached.mutate([3]);
  expect(two.cached()).toEqual([3]);
  // Another host is another entry.
  mounted(() => models(host("laptop")));
  expect(source.calls.length).toBe(2);
  one.unmount();
  two.unmount();
});

test("a replacement host keeps the last value while starting its own fetch", async () => {
  const source = asked<string>();
  const health = query((info, machine: ReturnType<typeof host>) => source.fetch(info, machine), { stale: Infinity });
  const old = host("desk");
  const replacement = host("desk");
  health.set([old], "saved");
  const stale = health.reload(old);
  const current = health.load(replacement);
  expect(source.calls.map((call) => call.args[0])).toEqual([old, replacement]);
  expect(source.calls[0].info.signal.aborted).toBe(true);

  const reader = mounted(() => health(replacement));
  expect(reader.cached()).toBe("saved");
  source.calls[0].answer("old runtime");
  await stale;
  expect(reader.cached()).toBe("saved");
  source.calls[1].answer("new runtime");
  expect(await current).toBe("new runtime");
  expect(reader.cached()).toBe("new runtime");
  reader.unmount();
});

test("a stale entry shows its value at once and refreshes in the background", async () => {
  const source = asked<string>();
  const file = query((info, path: string) => source.fetch(info, path), { stale: 20 });
  const first = mounted(() => file("/a"));
  source.last()?.answer("one");
  await settled();
  first.unmount();
  // Fresh: a new reader fetches nothing.
  const fresh = mounted(() => file("/a"));
  expect(source.calls.length).toBe(1);
  fresh.unmount();
  await after(30);
  const again = mounted(() => file("/a"));
  expect(again.cached()).toBe("one");
  expect(again.cached.loading()).toBe(true);
  expect(source.calls.length).toBe(2);
  source.last()?.answer("two");
  await settled();
  expect(again.cached()).toBe("two");
  again.unmount();
});

test("invalidate marks a typed prefix stale and fetches again what is read; an entity invalidates every query taking it", async () => {
  const source = asked<string>();
  const models = query((info, machine: { id: string }, agent: "codex" | "claude") => source.fetch(info, machine.id, agent), { stale: Infinity });
  const health = query((info, machine: { id: string }) => source.fetch(info, machine.id), { stale: Infinity });
  const [desk, laptop] = [host("desk"), host("laptop")];
  const readers = [mounted(() => models(desk, "codex")), mounted(() => models(desk, "claude")), mounted(() => models(laptop, "codex"))];
  for (const call of source.calls) call.answer("listed");
  await settled();
  expect(source.calls.length).toBe(3);

  models.invalidate(desk);
  expect(source.calls.slice(3).map((call) => call.args)).toEqual([["desk", "codex"], ["desk", "claude"]]);
  models.invalidate(desk, "claude");
  expect(source.calls.slice(5).map((call) => call.args)).toEqual([["desk", "claude"]]);
  models.invalidate();
  expect(source.calls.length).toBe(9);

  // An entry nobody reads is only marked: it fetches once read.
  const unread = health.load(laptop);
  source.last()?.answer("ok");
  await unread;
  invalidate(laptop);
  expect(source.calls.slice(10).map((call) => call.args)).toEqual([["laptop", "codex"]]);
  mounted(() => health(laptop));
  expect(source.last()?.args).toEqual(["laptop"]);
  readers.forEach((reader) => reader.unmount());
});

test("a fetch superseded by another is aborted and its late answer dropped", async () => {
  const source = asked<string>();
  const changes = query((info, workspace: string) => source.fetch(info, workspace));
  const reader = mounted(() => changes("/work"));
  const first = source.last();
  reader.cached.refetch();
  const second = source.last();
  expect(first?.info.signal.aborted).toBe(true);
  expect(second?.info.signal.aborted).toBe(false);
  expect(second?.info.refetching).toBe(true);
  second?.answer("new");
  first?.answer("old");
  await settled();
  expect(reader.cached()).toBe("new");
  // A refetch by prefix is asked for, as the entry's own.
  changes.refetch("/work");
  expect(source.last()?.info.refetching).toBe(true);
  source.last()?.answer("newer");
  await settled();
  expect(reader.cached()).toBe("newer");
  // Nobody reading it after its keep time: the running fetch is aborted with the entry.
  const brief = query((info, workspace: string) => source.fetch(info, workspace), { keepFor: 5 });
  const gone = mounted(() => brief("/work"));
  gone.unmount();
  await after(20);
  expect(source.last()?.info.signal.aborted).toBe(true);
  reader.unmount();
});

test("an error keeps the last value, shows as error() and is retried once on the next trigger, not in a loop", async () => {
  const source = asked<string>();
  const defaults = query((info, workspace: string) => source.fetch(info, workspace), { stale: Infinity });
  const reader = mounted(() => defaults("/work"));
  source.last()?.answer("saved");
  await settled();
  reader.cached.refetch();
  source.last()?.fail(new Error("offline"));
  await settled();
  expect(reader.cached()).toBe("saved");
  expect(reader.cached.error()).toEqual(new Error("offline"));
  expect(reader.cached.loading()).toBe(false);
  await after(20);
  expect(source.calls.length).toBe(2);
  revalidate();
  expect(source.calls.length).toBe(3);
  revalidate();
  expect(source.calls.length).toBe(3);
  source.last()?.answer("again");
  await settled();
  expect(reader.cached.error()).toBeUndefined();
  expect(reader.cached()).toBe("again");
  reader.unmount();
});

test("an entry survives a remount within its keep time, and is dropped after it", async () => {
  const source = asked<string>();
  const models = query((info, agent: string) => source.fetch(info, agent), { stale: Infinity, keepFor: 30 });
  const first = mounted(() => models("codex"));
  source.last()?.answer("gpt");
  await settled();
  first.unmount();
  await after(5);
  const remounted = mounted(() => models("codex"));
  expect(remounted.cached()).toBe("gpt");
  expect(remounted.cached.loading()).toBe(false);
  expect(source.calls.length).toBe(1);
  remounted.unmount();
  await after(60);
  const later = mounted(() => models("codex"));
  expect(later.cached()).toBeUndefined();
  expect(source.calls.length).toBe(2);
  later.unmount();
});

test("the app coming back refetches the stale entries being read, not fresh or unread ones", async () => {
  const source = asked<string>();
  const stale = query((info, path: string) => source.fetch(info, path), { stale: 0 });
  const fresh = query((info, path: string) => source.fetch(info, path), { stale: Infinity });
  const reader = mounted(() => stale("/read"));
  mounted(() => fresh("/read"));
  const unread = stale.load("/unread");
  for (const call of source.calls) call.answer("v");
  await unread;
  await settled();
  expect(source.calls.length).toBe(3);
  revalidate();
  expect(source.calls.slice(3).map((call) => call.args)).toEqual([["/read"]]);
  reader.unmount();
});

test("a reactive key follows its accessor, fetching nothing while it is undefined", async () => {
  const source = asked<string>();
  const file = query((info, path: string) => source.fetch(info, path), { stale: Infinity });
  const path = signal<string>();
  const reader = mounted(() => file(() => {
    const now = path();
    return now === undefined ? undefined : [now];
  }));
  expect(reader.cached()).toBeUndefined();
  expect(source.calls.length).toBe(0);
  path.set("/a");
  source.last()?.answer("A");
  await settled();
  expect(reader.cached()).toBe("A");
  path.set("/b");
  expect(reader.cached()).toBeUndefined();
  source.last()?.answer("B");
  await settled();
  path.set("/a");
  expect(reader.cached()).toBe("A");
  expect(source.calls.length).toBe(2);
  reader.unmount();
});

test("an entity coming back refetches what is read of it", async () => {
  const source = asked<string>();
  const health = query((info, machine: { id: string }) => source.fetch(info, machine.id), { stale: Infinity });
  const desk = host("desk");
  const reader = mounted(() => health(desk));
  source.last()?.answer("ok");
  await settled();
  desk.connected.set(false);
  expect(source.calls.length).toBe(1);
  // Unreachable: no trigger fetches it.
  revalidate();
  health.invalidate(desk);
  expect(source.calls.length).toBe(1);
  desk.connected.set(true);
  expect(source.calls.length).toBe(2);
  expect(reader.cached()).toBe("ok");
  reader.unmount();
});

test("a query follows a replacement host's connection even when its cache key stays the same", async () => {
  const source = asked<string>();
  const health = query((info, machine: ReturnType<typeof host>) => source.fetch(info, machine), { stale: Infinity });
  const original = host("desk");
  const replacement = host("desk");
  const selected = signal(original);
  const reader = mounted(() => health(() => [selected()]));
  source.last()?.answer("ok");
  await settled();

  selected.set(replacement);
  expect(reader.cached()).toBe("ok");
  expect(source.calls.length).toBe(2);
  expect(source.last()?.args[0]).toBe(replacement);
  source.last()?.answer("replacement");
  await settled();
  original.connected.set(false);
  original.connected.set(true);
  expect(source.calls.length).toBe(2);
  replacement.connected.set(false);
  replacement.connected.set(true);
  expect(source.calls.length).toBe(3);
  expect(source.last()?.args[0]).toBe(replacement);
  reader.unmount();
});

test("a reader holding a retired host cannot disable refreshes for the replacement", async () => {
  const source = asked<string>();
  const health = query((info, machine: ReturnType<typeof host>) => source.fetch(info, machine), { stale: Infinity });
  const original = host("desk");
  const replacement = host("desk");
  const older = mounted(() => health(original));
  const newer = mounted(() => health(replacement));
  source.last()?.answer("current");
  await settled();

  original.connected.set(false);
  health.invalidate(replacement);
  expect(source.calls.length).toBe(3);
  expect(source.last()?.args[0]).toBe(replacement);
  expect(older.cached()).toBe("current");
  expect(newer.cached()).toBe("current");
  older.unmount();
  newer.unmount();
});

test("set writes a pushed value as fresh, superseding a running fetch", async () => {
  const source = asked<number>();
  const count = query((info, name: string) => source.fetch(info, name), { stale: Infinity });
  const reader = mounted(() => count("a"));
  const received: (number | undefined)[] = [];
  effect(() => {
    if (!reader.cached.loading()) received.push(reader.cached());
  });
  count.set(["a"], 7);
  expect(received).toEqual([7]);
  expect(source.last()?.info.signal.aborted).toBe(true);
  expect(reader.cached()).toBe(7);
  expect(reader.cached.loading()).toBe(false);
  source.last()?.answer(1);
  await settled();
  expect(reader.cached()).toBe(7);
  reader.unmount();
});

test("a kept answer shows at once on a cold start, until this launch's comes", async () => {
  await Storage.setItem('query:testModels:["codex"]', JSON.stringify(["gpt-5"]));
  const source = asked<string[]>();
  const { testModels: models } = defineQueries({ testModels: query((info, agent: string) => source.fetch(info, agent), { keep: z.array(z.string()) }) });
  const reader = mounted(() => models("codex"));
  await after(20);
  expect(reader.cached()).toEqual(["gpt-5"]);
  expect(reader.cached.loading()).toBe(true);
  source.last()?.answer(["gpt-6"]);
  await settled();
  expect(reader.cached()).toEqual(["gpt-6"]);
  expect(await Storage.getItem('query:testModels:["codex"]')).toBe(JSON.stringify(["gpt-6"]));
  reader.unmount();
  // Unnamed, a kept query has nowhere to keep its answers.
  const unnamed = query(async (_, agent: string) => [agent], { keep: z.array(z.string()) });
  expect(() => unnamed("codex")).toThrow();
});

test("types: arguments, prefixes, values and kept schemas are checked against the declaration", () => {
  const models = query(async (_, machine: { id: string }, agent: "codex" | "claude") => [{ id: `${machine.id}:${agent}` }], { stale: Infinity });
  const desk = host("desk");
  // @ts-expect-error an agent the declaration does not take
  void models.load(desk, "gemini");
  // @ts-expect-error arguments in the wrong order
  void models.load("codex", desk);
  // @ts-expect-error a prefix must be leading arguments
  models.invalidate("codex");
  // @ts-expect-error a value of the wrong shape
  models.set([desk, "codex"], [{ name: "x" }]);
  // @ts-expect-error an accessor of the wrong arguments
  void (() => models(() => [desk]));
  // @ts-expect-error a parameter that is no value or entity
  query(async (_, callback: () => void) => callback);
  // @ts-expect-error a kept schema of another shape than the value
  query(async (_, agent: string) => [agent], { keep: z.array(z.number()) });
  void (() => {
    const value: { id: string }[] | undefined = models(desk, "codex")();
    const loaded: Promise<{ id: string }[]> = models.load(desk, "claude");
    return [value, loaded];
  });
});
