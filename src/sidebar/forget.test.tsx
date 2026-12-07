import { expect, open, test } from "nsh/test";
import { phone } from "../forms";

test("forgetting one machine leaves the other's workspaces and sessions listed", async () => {
  const app = await open("./forget.preview.tsx", phone.android);
  await app.waitFor("text:Desk session");
  await app.press("Forget Echo machine");
  await app.waitFor("text:Desk session");
  expect(app.shows("text:Echo")).toBe(false);
  expect(app.shows("text:api")).toBe(true);
});
