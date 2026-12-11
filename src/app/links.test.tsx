import { expect, open, test } from "nsh/test";
import { normalize } from "../lib/path";
import { inverts, isLocalPage, linkTarget, opensInKoi, pageUrl } from "./links";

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

test("pages a dev server serves (this machine, its network) are told from the web's", () => {
  const local = ["http://localhost:3000/", "http://127.0.0.1:5173", "https://app.localhost", "http://[::1]:8080/", "http://192.168.1.20:3000", "http://10.0.0.5", "http://172.20.1.1:4000", "http://studio.local:3000", "http://0.0.0.0:8000"];
  const web = ["https://example.com", "http://172.32.0.1", "https://fcbarcelona.com", "mailto:me@example.com", "http://8.8.8.8"];
  expect(local.filter(isLocalPage)).toEqual(local);
  expect(web.filter(isLocalPage)).toEqual([]);
});

test("web pages open where the setting says, Mod+Shift-click in the other; mail and other schemes always in their app", () => {
  const pages = ["https://example.com/", "http://localhost:5173/"];
  expect(pages.map((url) => opensInKoi(url, "koi"))).toEqual([true, true]);
  expect(pages.map((url) => opensInKoi(url, "koi", true))).toEqual([false, false]);
  expect(pages.map((url) => opensInKoi(url, "system"))).toEqual([false, false]);
  expect(pages.map((url) => opensInKoi(url, "system", true))).toEqual([true, true]);
  for (const url of ["mailto:me@example.com", "vscode://file/a.ts", "ftp://example.com/"]) {
    expect([opensInKoi(url, "koi"), opensInKoi(url, "koi", true), opensInKoi(url, "system", true)]).toEqual([false, false, false]);
  }
});

test("the inverting press is Mod+Shift: Command and Shift on Apple platforms, Control and Shift elsewhere, never one alone", () => {
  const held = (keys: Partial<Record<"control" | "shift" | "platform" | "alt", boolean>>) => ({ control: false, alt: false, shift: false, platform: false, altGraph: false, ...keys });
  for (const command of [false, true]) {
    const mod = command ? "platform" : "control";
    const other = command ? "control" : "platform";
    expect(inverts(held({ [mod]: true, shift: true }), command)).toBe(true);
    expect(inverts(held({ [mod]: true }), command)).toBe(false);
    expect(inverts(held({ shift: true }), command)).toBe(false);
    expect(inverts(held({ [other]: true, shift: true }), command)).toBe(false);
    // The keyboard's press, or a view that reports none.
    expect(inverts(held({}), command)).toBe(false);
    expect(inverts(undefined, command)).toBe(false);
  }
});

const desktop = { platform: "linux", width: 1600, height: 900 } as const;

/** Opens the session shown by its host and its mirror, with a reply of links; the system's opener recorded instead of run. */
async function withLinks(links: string, webLinks?: "koi" | "system") {
  const opened: { command: string; args: string[] }[] = [];
  const app = await open("./links.preview.tsx", {
    ...desktop,
    ...(webLinks && { storage: { preferences: JSON.stringify({ webLinks }) } }),
    modules: {
      process: { run: (command: string, args: string[]) => (opened.push({ command, args }), { code: 0, stdout: "", stderr: "" }) },
      // The system's app opens through NSH's file requests (`koi-files`), not a command.
      "koi-files": { "LocalFiles.open": async (path: string) => void opened.push({ command: "open", args: [path] }) },
    },
  });
  await app.waitFor("id:phone >> label:Prompt");
  await app.type("id:desk >> label:Prompt", links);
  await app.press("id:desk >> role:button[Send]");
  await app.waitFor("id:phone >> text:Needs approval");
  return { app, opened };
}

test("a mirror reaches its host's own pages at the host's address; other pages, and the host itself, as they are", () => {
  const mirror = { address: "192.168.1.20" };
  expect(pageUrl(mirror, "http://localhost:3000/app?x=1")).toBe("http://192.168.1.20:3000/app?x=1");
  expect(pageUrl(mirror, "http://127.0.0.1:5173/")).toBe("http://192.168.1.20:5173/");
  expect(pageUrl({ address: "fe80::1" }, "http://[::1]:8080/")).toBe("http://[fe80::1]:8080/");
  expect(pageUrl(mirror, "http://192.168.1.30:3000/")).toBe("http://192.168.1.30:3000/");
  expect(pageUrl(mirror, "https://example.com/")).toBe("https://example.com/");
  expect(pageUrl({}, "http://localhost:3000/")).toBe("http://localhost:3000/");
});

test("a web link in a reply opens in Koi's browser panel by default", async () => {
  const { app } = await withLinks("See [nsh](https://example.com/nsh)");
  await app.press("id:desk >> text:nsh");
  await app.waitFor("id:desk >> text:example.com");
  expect(app.openedUrls()).toEqual([]);
});

test("set to the system's browser, a web link opens there, a dev server's too", async () => {
  const { app } = await withLinks("See [nsh](https://example.com/nsh) at [the preview](http://localhost:5173/) or [mail](mailto:me@example.com)", "system");
  await app.press("id:desk >> text:nsh");
  await app.press("id:desk >> text:the preview");
  await app.press("id:desk >> text:mail");
  expect(app.openedUrls()).toEqual(["https://example.com/nsh", "http://localhost:5173/", "mailto:me@example.com"]);
});

test("a dev server's link opens in the browser panel, not the system's browser", async () => {
  const { app } = await withLinks("Running at [the preview](http://localhost:5173/)");
  await app.press("id:desk >> text:the preview");
  await app.waitFor("id:desk >> text:localhost:5173");
  expect(app.openedUrls()).toEqual([]);
});

// Once a panel is open, presses in the conversation do not land in headless runs (the dock's): each test presses one link.
test("a file's link opens it beside the conversation, Markdown rendered with its source a toggle away", async () => {
  const { app, opened } = await withLinks("See [the readme](README.md)");
  await app.press("id:desk >> text:the readme");
  await app.waitFor("id:desk >> text:/A native home for coding agents/");
  await app.press("id:desk >> role:radio[Source]");
  await app.waitFor("id:desk >> text:/# Koi/");
  expect(opened).toEqual([]);
  expect(app.openedUrls()).toEqual([]);
});

test("a code file's link opens it at its line", async () => {
  const { app } = await withLinks("See [the app](src/app.ts:75)");
  await app.press("id:desk >> text:the app");
  await app.waitFor("id:desk >> text:app.ts");
  await app.waitFor("id:desk >> text:/line75 = 75/");
});

test("a link in a Markdown file opens its target from the file's folder", async () => {
  const { app } = await withLinks("See [the readme](README.md)");
  await app.press("id:desk >> text:the readme");
  await app.press("id:desk >> text:the principles");
  await app.waitFor("id:desk >> text:Nothing billed in tests");
});

test("a file panel opens its file in the system's app", async () => {
  const { app, opened } = await withLinks("See [the readme](README.md)");
  await app.press("id:desk >> text:the readme");
  await app.waitFor("id:desk >> text:/A native home for coding agents/");
  await app.press("id:desk >> role:button[Open in default app]");
  expect(opened).toEqual([{ command: "open", args: ["/work/koi/README.md"] }]);
});

test("on a mirror a file's link opens it too, read from the machine that has it", async () => {
  const { app, opened } = await withLinks("See [the readme](README.md)");
  await app.press("id:phone >> text:the readme");
  await app.waitFor("id:phone >> text:/A native home for coding agents/");
  // Its app is on the other machine: the path is copied instead.
  await app.press("id:phone >> role:button[Copy path (the file is on studio)]");
  await app.waitFor("text:README.md is on studio · Path copied");
  expect(app.clipboard()).toBe("/work/koi/README.md");
  expect(opened).toEqual([]);
});

test("a file that can't be shown says why", async () => {
  for (const [link, says] of [["gone.md", "Couldn't open gone.md"], ["koi.db", "Binary file"], ["dump.log", "Too large to preview"]]) {
    const { app } = await withLinks(`See [it](${link})`);
    await app.press("id:desk >> text:it");
    await app.waitFor(`id:desk >> text:${says}`);
  }
});
