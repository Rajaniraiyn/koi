import { expect, open, test } from "nsh/test";

const desktop = { platform: "linux", width: 1000, height: 700 } as const;
const phone = { platform: "ios", width: 390, height: 844 } as const;

test("a terminal starts a shell in the session's workspace at its size, shows its output and title, and takes what is typed", async () => {
  const app = await open("./terminal.preview.tsx", desktop);
  await app.waitFor("text:Started in /work");
  await app.waitFor("text:/^\\$/");
  expect(app.shows("text:/^Size \\d+x\\d+$/")).toBe(true);
  await app.waitFor("text:Title shell 1");
  await app.type("label:Terminal", "ls\n");
  await app.waitFor('text:Typed ["ls\\r"]');
  await app.waitFor("text:$ ls");
  expect(app.shows("role:button[Restart]")).toBe(false);
});

test("a shell that exits says how, and Restart starts another in the same panel", async () => {
  const app = await open("./terminal.preview.tsx", desktop);
  await app.waitFor("text:Started in /work");
  await app.type("label:Terminal", "exit 3\n");
  await app.waitFor("text:The shell exited with code 3");
  await app.press("role:button[Restart]");
  await app.waitFor("text:/^Shells 2,/");
  await app.waitFor("text:The shell exited with code 3", { state: "gone" });
});

test("a shell that exits cleanly closes its panel", async () => {
  const app = await open("./terminal.preview.tsx", desktop);
  await app.waitFor("text:Started in /work");
  await app.type("label:Terminal", "exit 0\n");
  await app.waitFor("label:Terminal", { state: "gone" });
  expect(app.shows("text:/The shell exited/")).toBe(false);
});

test("the folder a shell says it is in names its tab over the title it sets, its whole path in the tooltip", async () => {
  const app = await open("./terminal.preview.tsx", desktop);
  await app.waitFor("text:Title shell 1");
  await app.type("label:Terminal", "cd /work/src/app\n");
  await app.waitFor("text:Title app in /work/src/app");
});

test("a panel hidden and shown again draws the same shell's output, and closing it ends the shell", async () => {
  const app = await open("./terminal.preview.tsx", desktop);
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
  const app = await open("./terminal.preview.tsx", phone);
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
