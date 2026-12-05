import { expect, open, test } from "nsh/test";
import { linkTarget, normalize } from "./links";

test("a reply's links point at pages, at the workspace's files (lines too) or at places in the reply", () => {
  const at = (url: string) => linkTarget(url, "/work/koi", "/home/me");
  expect(at("https://example.com/a#b")).toEqual({ kind: "url", url: "https://example.com/a#b" });
  expect(at("mailto:me@example.com")).toEqual({ kind: "url", url: "mailto:me@example.com" });
  expect(at("#usage")).toEqual({ kind: "anchor" });
  expect(at("README.md")).toEqual({ kind: "file", path: "/work/koi/README.md", line: undefined });
  expect(at("./docs/principles.md")).toEqual({ kind: "file", path: "/work/koi/docs/principles.md", line: undefined });
  expect(at("README.md:12")).toEqual({ kind: "file", path: "/work/koi/README.md", line: 12 });
  expect(at("src/app.ts:12:5")).toEqual({ kind: "file", path: "/work/koi/src/app.ts", line: 12 });
  expect(at("src/app.ts#L12-L20")).toEqual({ kind: "file", path: "/work/koi/src/app.ts", line: 12 });
  expect(at("../other/My%20Notes.md")).toEqual({ kind: "file", path: "/work/other/My Notes.md", line: undefined });
  expect(at("/etc/hosts")).toEqual({ kind: "file", path: "/etc/hosts", line: undefined });
  expect(at("~/notes.md")).toEqual({ kind: "file", path: "/home/me/notes.md", line: undefined });
  expect(at("file:///work/koi/a.md")).toEqual({ kind: "file", path: "/work/koi/a.md", line: undefined });
  expect(normalize("C:\\work\\koi\\..\\a.md")).toBe("C:/work/a.md");
});

const desktop = { platform: "linux", width: 1400, height: 800 } as const;

/** Opens the session shown by its host and its mirror, the system's opener recorded instead of run. */
async function withLinks() {
  const opened: { command: string; args: string[] }[] = [];
  const app = await open("./links.preview.tsx", {
    ...desktop,
    modules: { process: { run: (command: string, args: string[]) => (opened.push({ command, args }), { code: 0, stdout: "", stderr: "" }) } },
  });
  await app.waitFor("id:phone >> text:Ask anything");
  await app.type("id:desk >> text:Ask anything", "See [the readme](README.md), [principles](docs/principles.md:3), [setup](scripts/setup.sh) and [nsh](https://example.com/nsh)");
  await app.press("id:desk >> role:button[Send]");
  await app.waitFor("id:phone >> text:Needs approval");
  return { app, opened };
}

test("a web link in a reply opens in the browser", async () => {
  const { app } = await withLinks();
  await app.press("id:desk >> text:nsh");
  expect(app.openedUrls()).toEqual(["https://example.com/nsh"]);
});

test("a file's link opens it from the session's workspace, on the machine that runs the agent", async () => {
  const { app, opened } = await withLinks();
  await app.press("id:desk >> text:the readme");
  await app.press("id:desk >> text:principles");
  // A script would run: its folder opens instead.
  await app.press("id:desk >> text:setup");
  expect(opened).toEqual([
    { command: "gio", args: ["open", "/work/koi/README.md"] },
    { command: "gio", args: ["open", "/work/koi/docs/principles.md"] },
    { command: "gio", args: ["open", "/work/koi/scripts"] },
  ]);
  expect(app.openedUrls()).toEqual([]);
});

test("on a mirror a file's link copies its path and says which machine has it", async () => {
  const { app, opened } = await withLinks();
  await app.press("id:phone >> text:the readme");
  await app.waitFor("text:README.md is on studio · Path copied");
  expect(app.clipboard()).toBe("/work/koi/README.md");
  expect(opened).toEqual([]);
});

test("a file that will not open says so", async () => {
  const app = await open("./links.preview.tsx", {
    ...desktop,
    modules: { process: { run: () => ({ code: 2, stdout: "", stderr: "gio: file does not exist" }) } },
  });
  await app.waitFor("id:desk >> text:Ask anything");
  await app.type("id:desk >> text:Ask anything", "See [gone](gone.md)");
  await app.press("id:desk >> role:button[Send]");
  await app.press("id:desk >> text:gone");
  await app.waitFor("text:Couldn't open gone.md");
});
