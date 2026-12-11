// Settings' search: the index held to the pages, what it finds, and the field as each OS places it and the keyboard
// drives it.
import { readFile } from "fs/promises";
import { expect, open, test } from "nsh/test";
import { desktop } from "../forms";
import { derived, find, written } from "./search";

/** This folder: the module's own path is a file URL on some systems and a plain path (`d:/koi/…`) on Windows. */
const here = import.meta.url.replace(/^file:\/\//, "").replace(/[^/]*$/, "");
const pages = ["general.tsx", "appearance.tsx", "system.tsx", "usage.tsx", "settings.tsx"];

/** Literal labels of rows and titles of sections in the pages that are not settings to find, each with its reason. */
const notSettings: Record<string, string> = {
  "No machines yet": "the empty state of Devices' machines",
  "No machine connected": "the empty state of a page that needs a machine",
  "No isolated checkouts": "the empty state of the checkouts' list",
  Machine: "a page's choice of machine, shown only with several: a filter, not a setting",
};

/** The labels the pages write out: rows' `label="…"` and sections' `title="…"`. */
async function literals() {
  const rows = /<(?:Row|SwitchRow|MenuRow|SegmentedRow)\b(?:\s+(?:stacked(?:="[^"]*")?|dense|icon=\{[^}]*\}))*\s+label="([^"]+)"/g;
  const sections = /<Section\s+title="([^"]+)"/g;
  const texts = await Promise.all(pages.map((page) => readFile(`${here}${page}`, "utf8")));
  return {
    rows: texts.flatMap((text) => [...text.matchAll(rows)].map((match) => match[1]!)),
    sections: texts.flatMap((text) => [...text.matchAll(sections)].map((match) => match[1]!)),
  };
}

test("the index lists every row the pages write out, and nothing they do not", async () => {
  const { rows, sections } = await literals();
  const indexed = [...written, ...derived()];
  const labels = new Set(indexed.map((setting) => setting.label));
  const titles = new Set(indexed.flatMap((setting) => [setting.label, setting.section ?? ""]));
  expect(rows.length).toBeGreaterThan(30);
  expect(rows.filter((label) => !labels.has(label) && !(label in notSettings))).toEqual([]);
  expect(sections.filter((title) => !titles.has(title) && !(title in notSettings))).toEqual([]);
  const inPages = new Set([...rows, ...sections]);
  expect(written.map((setting) => setting.label).filter((label) => !inPages.has(label))).toEqual([]);
});

test("a search finds rows by label, description and choices, grouped by page in the list's order", () => {
  const shown = [
    { id: "general" as const, label: "General", icon: "" },
    { id: "appearance" as const, label: "Appearance", icon: "" },
  ];
  const settings = written.map((setting) => ({ ...setting, when: undefined }));
  expect(find("", shown, settings)).toEqual([]);
  // A description: "error" is only in a notification's.
  expect(find("error", shown, settings).flatMap((group) => group.results.map((result) => result.label))).toEqual(["Notify when a session finishes"]);
  // A choice's name.
  expect(find("dark", shown, settings)[0]?.results[0]?.label).toBe("Theme");
  // Labels that start with the words first; the page itself where its name matches.
  expect(find("appearance", shown, settings).find((group) => group.page.id === "appearance")?.results[0]).toMatchObject({ label: "Appearance", row: false });
  const conversation = find("conversation", shown, settings).find((group) => group.page.id === "appearance")!.results.map((result) => result.label);
  expect(conversation.slice(0, 2)).toEqual(["Conversation width", "Conversation background"]);
  // A row the page does not show is not offered.
  expect(find("tray", shown, written.map((setting) => setting.label === "Keep running in the tray" ? { ...setting, when: () => false } : setting))).toEqual([]);
});

test("Linux: the field in the rail's bar finds a setting, opens its page and lights its row", async () => {
  const app = await open("./settings.preview.tsx", desktop.linux);
  await app.waitFor("label:Search");
  // In the bar, which still drags the window around it.
  const bar = app.layout("id:title-bar >> nth=0")!;
  const field = app.layout("label:Search")!;
  expect(field.y + field.height).toBeLessThanOrEqual(bar.y + bar.height);
  await app.type("label:Search", "approval");
  await app.waitFor("label:Notify when a session needs approval, General");
  expect(app.shows("label:Devices")).toBe(false);
  await app.press("label:Notify when a session needs approval, General");
  await app.waitFor("id:setting:Notify when a session needs approval");
  expect(app.viewStyle("id:setting:Notify when a session needs approval")?.backgroundColor).toBeTruthy();
  await app.waitUntil(() => !app.viewStyle("id:setting:Notify when a session needs approval")?.backgroundColor, { timeout: 4000 });
  // The search stays until it is cleared, which gives the pages back.
  expect(app.value("label:Search")).toBe("approval");
  await app.press("label:Clear search");
  await app.waitFor("label:Devices");
});

test("the keyboard: Mod+F, the arrows through the results, Return and Escape", async () => {
  const app = await open("./settings.preview.tsx", desktop.linux);
  const typeKeys = async (text: string) => {
    for (const key of text) await app.keyboard.press(key);
  };
  await app.press("label:General");
  // Mod+F gives the field the keys.
  await app.keyboard.press("mod+f");
  await typeKeys("wrap");
  expect(app.value("label:Search")).toBe("wrap");
  await app.waitFor("label:Wrap long lines, Appearance");
  // Down goes into the results and stops at their end; Up comes back to the field, which takes the keys again.
  await app.keyboard.press("down");
  await app.keyboard.press("up");
  await typeKeys("x");
  expect(app.value("label:Search")).toBe("wrapx");
  await app.keyboard.press("backspace");
  await app.waitFor("label:Wrap long lines, Appearance");
  await app.keyboard.press("down");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.waitFor("id:setting:Wrap long lines");
  expect(app.viewStyle("id:setting:Wrap long lines")?.backgroundColor).toBeTruthy();
  // Escape on a result clears the search and puts the keys back in the field.
  await app.keyboard.press("escape");
  await app.waitFor("label:Devices");
  expect(app.value("label:Search")).toBe("");
  await typeKeys("corners");
  // Return in the field opens the first result.
  await app.keyboard.press("enter");
  await app.waitFor("id:setting:Corners");
  expect(app.viewStyle("id:setting:Corners")?.backgroundColor).toBeTruthy();
  // Escape in the field clears it.
  await app.keyboard.press("mod+f");
  await app.keyboard.press("escape");
  expect(app.value("label:Search")).toBe("");
  await app.waitFor("label:Devices");
});

test("macOS: the field sits under the traffic lights, atop the sidebar", async () => {
  const app = await open("./settings.preview.tsx", desktop.macos);
  await app.waitFor("label:Search");
  const bar = app.layout("id:title-bar >> nth=0")!;
  expect(app.layout("label:Search")!.y).toBeGreaterThanOrEqual(bar.y + bar.height);
});

test("Windows: the field says Find a setting, in the rail's bar", async () => {
  const app = await open("./settings.preview.tsx", { platform: "windows", width: 1000, height: 700 });
  await app.waitFor("label:Find a setting");
  const bar = app.layout("id:title-bar >> nth=0")!;
  const field = app.layout("label:Find a setting")!;
  expect(field.y + field.height).toBeLessThanOrEqual(bar.y + bar.height);
});

test("a phone's list of pages starts with the field, and a result pushes its page", async () => {
  const app = await open("./settings.preview.tsx", { platform: "ios", width: 390, height: 844 });
  await app.waitFor("label:Search");
  await app.type("label:Search", "wrap");
  await app.waitFor("label:Wrap long lines, Appearance");
  expect(app.shows("label:Devices")).toBe(false);
  await app.press("label:Wrap long lines, Appearance");
  await app.waitFor("id:setting:Wrap long lines");
  await app.back();
  // Back to the results, as iOS's Settings keeps them.
  await app.waitFor("label:Wrap long lines, Appearance");
});

// Where no window of Settings' own has a bar (a browser, a phone either way up), the field heads the list of pages,
// in the OS's words: Android's "Search settings", "Search" elsewhere.
const atop = [
  { name: "a browser beside the page", options: { platform: "web", width: 1000, height: 700 }, label: "Search" },
  { name: "an Android phone", options: { platform: "android", width: 390, height: 844 }, label: "Search settings" },
  { name: "a phone on its side", options: { platform: "ios", width: 844, height: 390 }, label: "Search" },
] as const;

for (const each of atop) {
  test(`${each.name}: the field heads the list of pages and finds a setting`, async () => {
    const app = await open("./settings.preview.tsx", each.options);
    await app.waitFor(`label:${each.label}`);
    expect(app.shows("id:title-bar")).toBe(false);
    expect(app.layout(`label:${each.label}`)!.y).toBeLessThan(app.layout("label:General")!.y);
    await app.type(`label:${each.label}`, "wrap");
    await app.waitFor("label:Wrap long lines, Appearance");
  });
}
