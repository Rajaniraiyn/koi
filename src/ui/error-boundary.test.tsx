import { open, test } from "nsh/test";

// `Contained` (error-boundary.tsx): a part that throws shows a line in its place; the rest stays, and Try again renders it anew.
test("a part that fails says so in its place, the others stay, and Try again renders it again", async () => {
  const app = await open("./error-boundary.preview.tsx", { platform: "linux", width: 600, height: 400 });
  await app.waitFor("text:This panel couldn't be shown.");
  await app.waitFor("text:bad render");
  await app.waitFor("text:Healthy part");
  await app.press("text:Mend");
  await app.press("role:button[Try again]");
  await app.waitFor("text:Fragile part");
});
