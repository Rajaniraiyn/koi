import { expect, open, test } from "nsh/test";

// While a turn runs, the other harnesses are locked; why is visible text, since a tooltip is a pointer's alone.
const reason = "text:Wait for the current turn to finish";

test("a desktop's open picker says why the other harnesses are locked, with no hover", async () => {
  const app = await open("./model-lock.preview.tsx", { platform: "linux", width: 900, height: 700 });
  await app.press("role:button[Model]");
  await app.waitFor("label:Models");
  await app.waitFor(reason);
  expect(app.accessibility("label:Codex: Wait for the current turn to finish")?.disabled).toBe(true);
});

for (const platform of ["android", "ios"] as const) {
  test(`a ${platform} phone's model sheet says why the other harnesses are locked`, async () => {
    const app = await open("./model-lock.preview.tsx", { platform });
    await app.press("role:button[Model]");
    await app.waitFor(reason);
    await app.back();
    await app.waitFor(reason, { state: "gone" });
  });
}
