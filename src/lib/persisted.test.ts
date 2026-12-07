import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { z } from "zod";
import { remembered } from "./persisted";

test("an older refresh cannot replace the answer kept for the next launch", async () => {
  const pending: ((answer: string) => void)[] = [];
  const cache = remembered("answer", z.string(), () => new Promise<string>((resolve) => {
    pending.push(resolve);
  }));
  const older = cache.refresh();
  const newer = cache.refresh();
  pending[1]("new");
  await newer;
  pending[0]("old");
  await older;
  expect(await cache.get(true)).toBe("new");
  expect(await Storage.getItem("answer")).toBe('"new"');
});
