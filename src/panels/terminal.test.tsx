import { expect, open, test } from "nsh/test";
import { desktop, phone } from "../forms";

test("a terminal starts a shell in the session's workspace at its size, shows its output and title, and takes what is typed", async () => {
  const app = await open("./terminal.preview.tsx", desktop.linux);
  await app.waitFor("text:Started in /work");
  await app.waitFor("text:/^\\$/");
  expect(app.shows("text:/^Size \\d+x\\d+$/")).toBe(true);
  await app.waitFor("text:Title shell 1");
  await app.type("label:Terminal", "ls\n");
  await app.waitFor('text:Typed ["ls\\r"]');
  await app.waitFor("text:$ ls");
  expect(app.shows("role:button[Restart]")).toBe(false);
});

for (const [name, form] of [["desktop", desktop.linux], ["phone", phone.android]] as const) {
  test(`on a ${name} a shell that exits says how, and Restart starts another in the same panel`, async () => {
    const app = await open("./terminal.preview.tsx", form);
    await app.waitFor("text:Started in /work");
    await app.type("label:Terminal", "exit 3\n");
    await app.waitFor("text:The shell exited with code 3");
    // Restart beside the message, in a wide panel and a narrow one alike (`ActionRow`), whole either way.
    const said = app.layout("text:The shell exited with code 3");
    const restart = app.layout("role:button[Restart]");
    if (!said || !restart) throw new Error("no layout for the ended bar");
    expect(restart.clipped).toBe(false);
    expect(restart.x + restart.width).toBeLessThanOrEqual(form.width);
    expect(restart.x).toBeGreaterThanOrEqual(said.x + said.width);
    expect(restart.y).toBeLessThan(said.y + said.height);
    await app.press("role:button[Restart]");
    await app.waitFor("text:/^Shells 2,/");
    await app.waitFor("text:The shell exited with code 3", { state: "gone" });
    // Below what the last one printed.
    await app.waitFor("text:── Restarted ──");
    expect(app.shows("text:$ exit 3")).toBe(true);
  });
}

test("relaunched, a terminal comes back as a live shell in the folder it was in, below what the last one printed", async () => {
  const app = await open("./terminal.preview.tsx", desktop.linux);
  await app.waitFor("text:Started in /work");
  await app.type("label:Terminal", "cd /work/src/app\n");
  await app.type("label:Terminal", "echo before\n");
  await app.waitFor("text:$ echo before");
  // The host keeps a terminal a beat after its output stops (and as the app quits).
  await app.wait(1500);
  await app.press("role:button[Hide panel]");
  await app.press("role:button[Relaunch]");
  await app.press("role:button[Show panel]");
  await app.waitFor("text:Started in /work, /work/src/app");
  await app.waitFor("text:── Session restored ──");
  await app.waitFor("text:Title app in /work/src/app");
  await app.type("label:Terminal", "echo after\n");
  await app.waitFor("text:$ echo after");
  const texts = app.texts();
  const [before, divider, after] = ["$ echo before", "── Session restored ──", "$ echo after"].map((text) => texts.indexOf(text));
  expect(before).toBeGreaterThan(-1);
  expect(before).toBeLessThan(divider);
  expect(divider).toBeLessThan(after);
  expect(app.shows("text:/The shell/")).toBe(false);
});

test("a shell that exits cleanly closes its panel", async () => {
  const app = await open("./terminal.preview.tsx", desktop.linux);
  await app.waitFor("text:Started in /work");
  await app.type("label:Terminal", "exit 0\n");
  await app.waitFor("label:Terminal", { state: "gone" });
  expect(app.shows("text:/The shell exited/")).toBe(false);
});

test("the folder a shell says it is in names its tab over the title it sets, its whole path in the tooltip", async () => {
  const app = await open("./terminal.preview.tsx", desktop.linux);
  await app.waitFor("text:Title shell 1");
  await app.type("label:Terminal", "cd /work/src/app\n");
  await app.waitFor("text:Title app in /work/src/app");
});

test("a panel hidden and shown again draws the same shell's output, and closing it ends the shell", async () => {
  const app = await open("./terminal.preview.tsx", desktop.linux);
  await app.waitFor("text:Started in /work");
  await app.type("label:Terminal", "echo kept");
  await app.waitFor("text:$ echo kept");
  await app.press("role:button[Hide panel]");
  await app.waitFor("label:Terminal", { state: "gone" });
  await app.press("role:button[Show panel]");
  await app.waitFor("text:$ echo kept");
  expect(app.shows("text:Shells 1, ended 0")).toBe(true);
  await app.press("role:button[Close panel]");
  await app.waitFor("text:Shells 1, ended 1");
  expect(app.shows("text:Title none")).toBe(true);
});

test("on a phone the key bar sends Esc, Tab, the arrows, and Ctrl with the next key", async () => {
  const app = await open("./terminal.preview.tsx", phone.ios);
  await app.waitFor("text:Started in /work");
  await app.press("role:button[Esc]");
  await app.press("role:button[Tab]");
  await app.press("role:button[Up]");
  await app.press("label:Control, for the next key");
  await app.type("label:Terminal", "c");
  await app.waitFor(`text:Typed [${JSON.stringify("\x1b\t\x1b[A\x03")}]`);
});

test("Ctrl and a key send its control character", async () => {
  const { withControl } = await import("./terminal");
  expect(withControl("c")).toBe("\x03");
  expect(withControl("D")).toBe("\x04");
  expect(withControl("[")).toBe("\x1b");
  expect(withControl("ab")).toBe("\x01b");
  expect(withControl("1")).toBe("1");
});

test("a fresh terminal fills its frame and no more: the rows it tells the shell fit inside it, so nothing scrolls", async () => {
  const app = await open("./terminal.preview.tsx", desktop.linux);
  await app.waitFor("text:/^Size \\d+x\\d+$/");
  const frame = app.layout("id:terminal");
  const size = app.texts().find((text) => /^Size \d+x\d+$/.test(text)) ?? "";
  const rows = Number(size.split("x")[1]);
  // The theme's line (18 points) a row, under the terminal's padding: the rows never run past its frame, and leave less
  // than a row's height of it.
  const line = 18;
  expect(rows).toBeGreaterThan(1);
  expect(rows * line).toBeLessThanOrEqual(frame?.height ?? 0);
  expect((frame?.height ?? 0) - rows * line).toBeLessThan(line + 8);
});

test("a panel collapsed to nothing and shown again draws its shell's screen whole: nothing cut short, nothing to scroll", async () => {
  const app = await open("./terminal.preview.tsx", desktop.linux);
  await app.waitFor("text:/^Size \\d+x\\d+$/");
  const size = app.texts().find((text) => /^Size \d+x\d+$/.test(text));
  await app.type("label:Terminal", "echo kept\n");
  await app.waitFor("text:$ echo kept");
  // Still mounted, the view measures no cells, past the time a size takes to hold; the shell is not told.
  await app.press("role:button[Collapse panel]");
  await app.wait(500);
  await app.press("role:button[Expand panel]");
  await app.wait(500);
  expect(app.texts()).toContain(size);
  expect(app.shows("text:$ echo kept")).toBe(true);
  // The screen's rows and no more: the lines above the cursor did not go to the scrollback.
  const scrolled = await app.scroll("id:terminal", -100).then(
    () => "scrolled",
    (error: unknown) => String(error),
  );
  expect(scrolled).toMatch(/at 0 of 0/);
});
