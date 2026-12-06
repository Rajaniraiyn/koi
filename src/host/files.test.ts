import { expect, test } from "nsh/test";
import { imageType, isWithin, patchFiles } from "./files";

/** `git diff HEAD` as `changes` runs it, in a repository with a deletion, a binary change, a rename and an edit. */
const patch = `diff --git a/gone.txt b/gone.txt
deleted file mode 100644
index 286c5f5..0000000
--- a/gone.txt
+++ /dev/null
@@ -1 +0,0 @@
-gone
diff --git a/logo.bin b/logo.bin
index bdc955b..8835708 100644
Binary files a/logo.bin and b/logo.bin differ
diff --git a/old.md b/new.md
similarity index 100%
rename from old.md
rename to new.md
diff --git a/src/a.ts b/src/a.ts
index 4cb29ea..ea14db2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 one
-two
+2
 three
+four
diff --git a/fresh.txt b/fresh.txt
new file mode 100644
--- /dev/null
+++ b/fresh.txt
@@ -0,0 +1 @@
+fresh
`;

test("a workspace's patch lists its files with git's status and their lines added and deleted", () => {
  expect(patchFiles(patch)).toEqual([
    { path: "gone.txt", status: "deleted", binary: false, added: 0, deleted: 1 },
    { path: "logo.bin", status: "modified", binary: true, added: 0, deleted: 0 },
    { path: "new.md", oldPath: "old.md", status: "renamed", binary: false, added: 0, deleted: 0 },
    { path: "src/a.ts", status: "modified", binary: false, added: 2, deleted: 1 },
    { path: "fresh.txt", status: "added", binary: false, added: 1, deleted: 0 },
  ]);
  expect(patchFiles("")).toEqual([]);
});

test("a file's extension says whether it previews as an image", () => {
  expect([imageType("a/logo.PNG"), imageType("icon.svg"), imageType("notes.md"), imageType("Makefile")]).toEqual(["image/png", "image/svg+xml", undefined, undefined]);
});

test("a path is within a root once its .. are folded; a relative path never is", () => {
  const roots = ["/home/me", "/srv/app/"];
  expect(isWithin("/home/me/notes.md", roots)).toBe(true);
  expect(isWithin("/srv/app", roots)).toBe(true);
  expect(isWithin("/home/me/../other/x", roots)).toBe(false);
  expect(isWithin("/home/meow/x", roots)).toBe(false);
  expect(isWithin("notes.md", roots)).toBe(false);
  expect(isWithin("C:\\Users\\me\\a.txt", ["c:/Users/me"])).toBe(true);
});
