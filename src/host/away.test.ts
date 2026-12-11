// The app out of sight (`lifecycle() === "background"`) lets go of what nobody shows, through the one effect in `away.ts`.
import { expect, open, test } from "nsh/test";

test("a host cuts its warm chats when the app goes to the background, and keeps the usual budget when it is shown again", async () => {
  const app = await open("./away.preview.tsx", { platform: "macos", width: 400, height: 300 });
  await app.press("role:button[Visit]");
  await app.waitFor("text:visited");
  await app.press("role:button[Look]");
  await app.waitFor("text:warm 3");

  await app.setLifecycle("background");
  await app.press("role:button[Look]");
  await app.waitFor("text:warm 1");

  // Back in front the cut stays (what went is read again when opened), and a chat left now is kept under the usual budget.
  await app.setLifecycle("active");
  await app.press("role:button[Visit]");
  await app.waitFor("text:visited");
  await app.press("role:button[Look]");
  await app.waitFor("text:warm 3");
});
