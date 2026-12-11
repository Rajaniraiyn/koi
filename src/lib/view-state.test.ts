import { expect, test } from "nsh/test";
import { createSessionViews, viewLimit } from "./view-state";

test("keeps a session's anchor and what it opened", () => {
  const views = createSessionViews(3);
  const view = views.of("m\na");
  view.anchor = { row: "u12", offset: 40 };
  view.opened.set("group", true);
  expect(views.of("m\na")).toBe(view);
  expect(views.peek("m\na")?.anchor).toEqual({ row: "u12", offset: 40 });
  expect(views.peek("m\nb")).toBeUndefined();
});

test("lets the least recently used session go past the limit", () => {
  const views = createSessionViews(3);
  for (const key of ["a", "b", "c"]) views.of(key).opened.set("x", true);
  // Reading `a` makes `b` the oldest.
  views.of("a");
  views.of("d");
  expect(views.size).toBe(3);
  expect(views.peek("b")).toBeUndefined();
  expect(views.peek("a")?.opened.get("x")).toBe(true);
});

test("holds 256 sessions as the panels' views do", () => {
  const views = createSessionViews(viewLimit);
  for (let n = 0; n < 1000; n++) views.of(`s${n}`);
  expect(viewLimit).toBe(256);
  expect(views.size).toBe(256);
  expect(views.peek("s744")).toBeDefined();
  expect(views.peek("s743")).toBeUndefined();
});

test("keeps where a session's caret was, for the draft it was in", () => {
  const views = createSessionViews(3);
  views.of("m\na").editor = { text: "alpha beta", anchor: 7, head: 7 };
  expect(views.peek("m\na")?.editor).toEqual({ text: "alpha beta", anchor: 7, head: 7 });
  expect(views.peek("m\nb")?.editor).toBeUndefined();
});
