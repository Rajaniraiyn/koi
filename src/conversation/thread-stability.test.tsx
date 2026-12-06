import { expect, open, test } from "nsh/test";

// A thread changing at both ends (`long-thread.preview.tsx`): older turns page in at the top while a long reply
// streams at the bottom. The reader, scrolled up into the thread, keeps their place, and the rows they read are the
// same views, never drawn again: a hover card, which a remade row would drop, stays open, and the turn's reply, which
// only its row reads, is not read again.

type App = Awaited<ReturnType<typeof open>>;

/** How often turn `n`'s reply has been read: only its row reads it, as it draws. */
function readsOf(app: App, n: number): number {
  const reads: unknown = JSON.parse(app.storage().reads ?? "{}");
  const count = typeof reads === "object" && reads !== null ? Reflect.get(reads, String(n)) : undefined;
  return typeof count === "number" ? count : 0;
}

test("older turns paging in above a streaming reply leave the turn being read in place, its rows kept", async () => {
  const app = await open("./long-thread.preview.tsx", {
    platform: "macos",
    width: 1100,
    height: 900,
    reducedMotion: true,
    // 30 turns, 40 older ones to page in, the third from the end with tool calls; a reply of some 15 s.
    storage: { thread: "30,40,3,0", flood: "4000,10,150,400" },
  });
  await app.waitFor("role:button[Open]", { timeout: 30_000 });
  await app.press("role:button[Open]");
  await app.waitFor("text:prompt 69");
  await app.press("role:button[Stream]");
  await app.waitFor("role:button[/^Working for/]");
  // Up into the thread, away from the end it follows, to the turn with tool calls; and open its steps.
  await app.scroll("id:conversation", -1200);
  await app.waitFor("text:prompt 67");
  await app.press("role:button[/^Worked/]");
  const row = "role:button[Read src/file0.ts]";
  await app.waitFor(row);
  await app.press("role:button[Page later]");
  await app.hover(row);
  await app.waitFor("text:/^\\/work\\/src\\/file0\\.ts$/");
  const before = app.layout(row);
  const drawn = readsOf(app, 67);
  expect(drawn).toBeGreaterThan(0);
  // Every older page comes in, as the reply goes on streaming.
  await app.waitFor("text:Paged 4", { timeout: 10_000 });
  await app.wait(500);
  const after = app.layout(row);
  if (!before || !after) throw new Error("no layout");
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  // The same row, never drawn again: its hover card never closed, and its reply was not folded again.
  expect(app.shows("text:/^\\/work\\/src\\/file0\\.ts$/")).toBe(true);
  expect(readsOf(app, 67)).toBe(drawn);
  // The older turns are in the thread, above it.
  await app.scroll("id:conversation", -100_000);
  await app.waitFor("text:prompt 0");
}, 120_000);
