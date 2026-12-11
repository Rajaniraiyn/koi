import { expect, open, test } from "nsh/test";
import { desktop } from "../forms";

/** Opens the preview with the tray and the badge recorded instead of shown. */
async function withPresence(platform: "macos" | "windows" | "linux" = "macos") {
  const trays: { title?: { text: string }[]; tooltip?: string }[] = [];
  const badges: number[] = [];
  const app = await open("./presence.preview.tsx", {
    ...desktop.macos,
    platform,
    modules: {
      "nsh/desktop": { "Tray.set": (options: { title?: { text: string }[]; tooltip?: string }) => void trays.push(options) },
      nsh: { "Notifications.setBadge": (count: number) => void badges.push(count) },
    },
  });
  return { app, tray: () => trays.at(-1), badge: () => badges.at(-1) };
}

test("a session waiting on an approval counts on the badge and beside the tray icon, cleared once answered", async () => {
  const { app, tray, badge } = await withPresence();
  await app.waitUntil(() => badge() === 0);
  expect(tray()?.title).toBeUndefined();
  expect(tray()?.tooltip).toBe("Koi");
  await app.press("role:button[New session in work]");
  await app.type("label:Prompt", "Hello");
  await app.press("role:button[Send]");
  await app.waitFor("text:Needs approval");
  await app.waitUntil(() => badge() === 1);
  expect(tray()?.title).toEqual([{ text: "1" }]);
  expect(tray()?.tooltip).toBe("Koi · 1 session waits on you");
  await app.press("role:button[Allow]");
  await app.waitUntil(() => badge() === 0);
  expect(tray()?.title).toBeUndefined();
});

test("on macOS closing the main window hides it, the app runs on, and the Dock icon shows it again", async () => {
  const { app } = await withPresence();
  await app.waitUntil(() => app.window("main").state()?.visible === true);
  await app.window("main").pressClose();
  await app.waitUntil(() => app.window("main").state()?.visible === false);
  expect(app.windowIds()).toEqual(["main"]);
  expect(app.quit()).toBe(false);
  await app.reopen();
  await app.waitUntil(() => app.window("main").state()?.visible === true);
});

test("on Windows closing the main window still quits", async () => {
  const { app } = await withPresence("windows");
  await app.window("main").pressClose();
  await app.waitUntil(() => app.window("main").state() === null);
  expect(app.quit()).toBe(true);
});

test("on Linux closing the main window while an agent works asks first: Cancel keeps it, Quit quits", async () => {
  const { app } = await withPresence("linux");
  await app.press("role:button[New session in work]");
  await app.type("label:Prompt", "Hello");
  await app.press("role:button[Send]");
  await app.waitFor("text:Needs approval");
  const asked: string[] = [];
  let answer = "Cancel";
  app.onDialog((dialog) => (asked.push(dialog.title ?? ""), answer));
  await app.window("main").pressClose();
  await app.waitUntil(() => asked.length === 1);
  expect(asked[0]).toBe("Quit Koi?");
  expect(app.window("main").state()?.visible).toBe(true);
  expect(app.quit()).toBe(false);
  answer = "Quit";
  await app.window("main").pressClose();
  await app.waitUntil(() => app.quit());
});

test("on Linux closing the main window with no agent working quits at once", async () => {
  const { app } = await withPresence("linux");
  await app.window("main").pressClose();
  await app.waitUntil(() => app.window("main").state() === null);
  expect(app.quit()).toBe(true);
});

test("the app's main window hides on macOS's close press and comes back on reopen", async () => {
  const app = await open("../../app.tsx", desktop.macos);
  await app.waitUntil(() => app.window("main").state()?.visible === true);
  await app.window("main").pressClose();
  await app.waitUntil(() => app.window("main").state()?.visible === false);
  expect(app.quit()).toBe(false);
  await app.reopen();
  await app.waitUntil(() => app.window("main").state()?.visible === true);
});

test("the taskbar's progress: paused while a session waits on an approval, red for one failed unseen, indeterminate while one works", async () => {
  const { progressFor } = await import("./presence");
  expect(progressFor([])).toBeNull();
  expect(progressFor(["working"])).toEqual({ state: "indeterminate" });
  expect(progressFor(["working", "failed"])).toEqual({ state: "error", value: 1 });
  expect(progressFor(["failed", "approval", "working"])).toEqual({ state: "paused", value: 1 });
});

test("pressing a notification while the main window is hidden shows it again, and no other window", async () => {
  const app = await open("./notify.preview.tsx", desktop.macos);
  await app.waitUntil(() => app.window("main").state()?.visible === true);
  await app.window("main").pressClose();
  await app.waitUntil(() => app.window("main").state()?.visible === false);
  await app.openWithUrl(`koi://notification?id=${encodeURIComponent("elsewhere\nsession")}`);
  await app.waitUntil(() => app.window("main").state()?.visible === true && app.window("main").state()?.focused === true);
  expect(app.windowIds()).toEqual(["main"]);
});
