import { expect, test } from "nsh/test";
import { firstTurns, firstWindow } from "./settle";

const turns = (count: number) => Array.from({ length: count }, (_, at) => ({ key: `t${at}` }));

test("opens a session at its end with the last turns", () => {
  const drawn = firstWindow(turns(300));
  expect(drawn.length).toBe(firstTurns);
  expect(drawn[0].key).toBe("t290");
  expect(drawn.at(-1)?.key).toBe("t299");
});

test("draws a short session whole", () => {
  expect(firstWindow(turns(4))).toHaveLength(4);
});

test("draws the turns from just above where the reader left", () => {
  const drawn = firstWindow(turns(300), "t120");
  expect(drawn[0].key).toBe("t119");
  expect(drawn).toHaveLength(firstTurns);
  expect(firstWindow(turns(300), "t0")[0].key).toBe("t0");
  expect(firstWindow(turns(300), "t298").map(({ key }) => key)).toEqual(["t297", "t298", "t299"]);
});

test("a place that is not held opens at the end", () => {
  expect(firstWindow(turns(300), "gone")[0].key).toBe("t290");
});

test("the count drawn is the same at 30 and at 300 turns", () => {
  expect(firstWindow(turns(30)).length).toBe(firstWindow(turns(300)).length);
});
