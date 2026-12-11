import { expect, test } from "nsh/test";
import { createViews } from "./view";

test("a panel's view is put back as it was set, a field at a time, and a panel with no key remembers nothing", () => {
  const views = createViews(8);
  const files = views.of("files", "a");
  expect(files.get()).toEqual({});
  files.set({ expanded: ["src"] });
  files.set({ selected: "src/main.ts" });
  expect(views.of("files", "a").get()).toEqual({ expanded: ["src"], selected: "src/main.ts" });
  // Another kind of the same panel key, and another key, are their own.
  expect(views.of("file", "a").get()).toEqual({});
  expect(views.of("files", "b").get()).toEqual({});
  const alone = views.of("files", undefined);
  alone.set({ query: "x" });
  expect(alone.get()).toEqual({});
  expect(views.size).toBe(1);
});

test("the views kept are bounded: the least recently used goes first, and reading one keeps it", () => {
  const views = createViews(4);
  for (const key of ["a", "b", "c", "d"]) views.of("browser", key).set({ scroll: 1 });
  // `a` is read, so `b` is now the oldest.
  expect(views.of("browser", "a").get()).toEqual({ scroll: 1 });
  views.of("browser", "e").set({ scroll: 1 });
  expect(views.size).toBe(4);
  expect(views.of("browser", "b").get()).toEqual({});
  expect(views.of("browser", "a").get()).toEqual({ scroll: 1 });
  for (let each = 0; each < 1000; each++) views.of("browser", `k${each}`).set({ scroll: each });
  expect(views.size).toBe(4);
});
