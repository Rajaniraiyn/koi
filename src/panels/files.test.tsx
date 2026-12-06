// The files panel: a tree listed folder by folder by the host, here and on a mirror.
import { expect, open, test } from "nsh/test";

const app = () => open("./files.preview.tsx", { platform: "linux", width: 1200, height: 900 });

test("the workspace's top folder is listed first, folders first, with each file's change as git sees it", async () => {
  const shown = await app();
  await shown.waitFor("id:desk >> role:treeitem[README.md]");
  expect(shown.shows("id:desk >> label:Git status M")).toBe(true);
  // Folders first: secret and src above .gitignore and README.md.
  const src = shown.layout("id:desk >> role:treeitem[src]");
  const readme = shown.layout("id:desk >> role:treeitem[README.md]");
  expect(src?.y ?? 0).toBeLessThan(readme?.y ?? 0);
  // Only the top folder is asked for (by the panel here and by the mirror's, through the host).
  await shown.waitFor("id:phone >> role:treeitem[README.md]");
  await shown.waitFor("text:Listed: / /");
});

test("a folder is listed when it is first opened; the arrows move through its files and Return opens one", async () => {
  const shown = await app();
  await shown.press("id:desk >> role:treeitem[src]");
  await shown.waitFor("id:desk >> role:treeitem[app.tsx]");
  await shown.waitFor("text:Listed: / / src");
  await shown.press("id:desk >> role:treeitem[app.tsx]");
  await shown.keyboard.press("down");
  await shown.waitUntil(() => shown.accessibility("id:desk >> role:treeitem[main.ts]")?.selected === true);
  // Moving opened nothing; Return opens the file the keys are on.
  expect(shown.texts()).toContain("Opened: ");
  await shown.keyboard.press("enter");
  await shown.waitFor("text:Opened: file:/work/koi/src/main.ts");
});

test("a folder that can't be listed says why in its place", async () => {
  const shown = await app();
  await shown.press("id:desk >> role:treeitem[secret]");
  await shown.waitFor("id:desk >> text:Couldn't list this folder: Permission denied");
});

test("the filter lists the files that match, flat, with their folders", async () => {
  const shown = await app();
  await shown.waitFor("id:desk >> role:treeitem[README.md]");
  await shown.type("id:desk >> label:Filter files", "files");
  await shown.waitFor("id:desk >> role:treeitem[src/panels/files.tsx]");
  expect(shown.shows("id:desk >> role:treeitem[README.md]")).toBe(false);
  await shown.type("id:desk >> label:Filter files", "zzz");
  await shown.waitFor("id:desk >> text:No files match fileszzz");
});

test("the files are listed again on Refresh and once a turn ends", async () => {
  const shown = await app();
  await shown.waitFor("text:Listed: / /");
  await shown.press("id:desk >> role:button[Refresh]");
  await shown.waitFor("text:Listed: / / /");
  await shown.press("role:button[Run a turn]");
  // Both panels (here and on the mirror) list again.
  await shown.waitFor("text:Listed: / / / / /");
});
