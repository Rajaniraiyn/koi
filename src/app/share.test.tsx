import { expect, open, test } from "nsh/test";
import { until } from "../sync/testing";

const desktop = { platform: "macos", width: 1100, height: 720 } as const;
const palette = "label:Command palette";

test("every way to share a transcript points the share sheet somewhere: the menu's trigger, the row, else the session's header", async () => {
  const anchors: unknown[] = [];
  // The system's share sheet (a popover on macOS), recording what it points at.
  const modules = {
    "nsh-extra": {
      "Share.available": () => true,
      "Share.show": (options: { anchor?: unknown }) => (anchors.push(options.anchor), { action: "shared", target: null }),
    },
  };
  const app = await open("./command-palette.preview.tsx", { ...desktop, modules });
  await app.press("role:button[New session in work]");
  await app.type("label:Prompt", "Hello");
  await app.press("role:button[Send]");
  await app.waitFor("text:echo: Hello");

  // The session bar's menu: the trigger.
  await app.press("label:Session actions");
  await app.press("label:Share transcript");
  await until(() => anchors.length === 1);

  // The sidebar row's context menu (the system's): the row.
  await app.rightClick("label:Needs approval >> nth=0");
  await app.chooseMenuItem("Share transcript");
  await until(() => anchors.length === 2);

  // The command palette, which has no place of its own: the session's header.
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "share transcript");
  await app.keyboard.press("enter");
  await until(() => !app.shows(palette) && anchors.length === 3);

  expect(anchors.every((anchor) => anchor !== undefined && anchor !== null)).toBe(true);
});
