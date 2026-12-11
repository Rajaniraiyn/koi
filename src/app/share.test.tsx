import { expect, open, test } from "nsh/test";
import { until } from "../sync/testing";
import { desktop } from "../forms";

const palette = "label:Command palette";

test("sharing uses the menu trigger, sidebar row, or a dock anchor that survives sibling tabs", async () => {
  const anchors: unknown[] = [];
  // The system's share sheet (a popover on macOS), recording what it points at.
  const modules = {
    "nsh-extra": {
      "Share.available": () => true,
      "Share.show": (options: { anchor?: unknown }) => (anchors.push(options.anchor), { action: "shared", target: null }),
    },
  };
  const app = await open("./command-palette.preview.tsx", { ...desktop.macos, modules });
  await app.press("role:button[New session in work]");
  await app.type("label:Prompt", "Hello");
  await app.press("role:button[Send]");
  await app.waitFor("text:echo: Hello");

  // The session bar's menu: the trigger.
  await app.press("label:Session actions");
  await app.press("label:Share transcript");
  await until(() => anchors.length === 1);

  // The sidebar row's context menu (the system's): the row.
  // A pointer comes to the row before it clicks: the list's one menu is for the row the pointer is on.
  await app.hover("label:Needs approval >> nth=0");
  await app.rightClick("label:Needs approval >> nth=0");
  await app.chooseMenuItem("Share transcript");
  await until(() => anchors.length === 2);

  // A panel opened beside the conversation (it is alone in its group, so the launcher goes in a group of its own) leaves
  // the session header where it is.
  await app.press("label:Open a panel");
  await app.waitFor("role:tab[New tab]");
  expect(app.shows("id:session-title")).toBe(true);
  // A medium window shows every tab in one group, the conversation's first: its tab is no longer alone, so the header
  // gives way to the strip. The palette can still share the session, from an anchor that is still a live view.
  await app.setViewport(820, 700);
  await app.waitFor("id:session-title", { state: "gone" });
  await app.keyboard.press("mod+k");
  await app.type("label:Search commands", "share transcript");
  await app.keyboard.press("enter");
  await until(() => !app.shows(palette) && anchors.length === 3);

  expect(anchors.every((anchor) => anchor !== undefined && anchor !== null)).toBe(true);
});
