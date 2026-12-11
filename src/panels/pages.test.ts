import { expect, test } from "nsh/test";
import { previewHost } from "../preview";
import type { Where } from "./kind";
import { kept, shown } from "./pages";

const at: Where = { host: previewHost(), workspace: "/work" };
const page = (key: string) => ({ key, at });

test("the pages kept are the last shown, however many conversations they belong to, and showing one again makes it the newest", () => {
  for (const key of ["a", "b", "c", "d", "e"]) shown(page(key), 3);
  expect(kept(3).map(({ key }) => key)).toEqual(["c", "d", "e"]);
  shown(page("c"), 3);
  expect(kept(3).map(({ key }) => key)).toEqual(["d", "e", "c"]);
  // A smaller budget (a host over the wire) keeps fewer of them.
  expect(kept(1).map(({ key }) => key)).toEqual(["c"]);
  // What was let go stays gone: a larger budget later does not bring it back.
  expect(kept(10).map(({ key }) => key)).toEqual(["d", "e", "c"]);
});
