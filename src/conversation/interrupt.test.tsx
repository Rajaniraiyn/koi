import { expect, open, test } from "nsh/test";

const steerButton = "role:button[Interrupt the agent and send this now]";
const rowButton = "label:Interrupt and send: run the tests";

// A pending steer says it waits for the agent's next step; while the turn runs and the harness can be interrupted, the
// button after that note sends it now. A queued prompt offers the same, beside its plain Send now.
for (const [name, options] of [["desktop", { platform: "macos" as const, width: 1100, height: 800 }], ["phone", { platform: "android" as const, width: 360, height: 720 }]] as const) {
  test(`on ${name} a pending steer and a queued prompt offer to interrupt and send, only while the turn runs and the harness can be interrupted`, async () => {
    const app = await open("./interrupt.preview.tsx", options);
    await app.waitFor("text:Waiting for the agent's next step");
    await app.waitFor(rowButton);
    expect(app.enabled(steerButton)).toBe(true);
    expect(app.shows("label:Send now: run the tests")).toBe(true);
    // Its screenshot waits with it, over its words.
    const shot = app.layout("role:button[Open shot.png]");
    const said = app.layout("text:stop that and do this");
    if (!shot || !said) throw new Error("no layout for the pending steer");
    expect(shot.y + shot.height).toBeLessThanOrEqual(said.y);
    // Each sits whole on the screen; under a finger the drawn frame is the control's, and its slop (`slopFor`) makes up the target.
    for (const target of [steerButton, rowButton]) {
      const layout = app.layout(target);
      if (!layout) throw new Error(`no layout for ${target}`);
      expect(layout.clipped).toBe(false);
      expect(layout.x + layout.width).toBeLessThanOrEqual(options.width);
    }
    // The queued prompt's actions stand beside its words on the desktop and under them on the phone (`ActionRow`), so a
    // narrow tray never squeezes the prompt into a column.
    const words = app.layout("label:Queued: run the tests >> text:run the tests");
    const send = app.layout("label:Send now: run the tests");
    if (!words || !send) throw new Error("no layout for the queued row");
    if (name === "phone") expect(send.y).toBeGreaterThanOrEqual(words.y + words.height);
    else expect(send.y).toBeLessThan(words.y + words.height);
    await app.press(steerButton);
    await app.waitFor("text:calls: s1");
    await app.press(rowButton);
    await app.waitFor("text:calls: s1,q1");
    // The queue's Send now still steers as before.
    await app.press("label:Send now: run the tests");
    await app.waitFor("text:calls: s1,q1,send q1");

    // A harness that cannot be interrupted offers neither; the note stays.
    await app.press("text:Harness can interrupt");
    await app.waitFor("text:Harness cannot interrupt");
    expect(app.shows(steerButton)).toBe(false);
    expect(app.shows(rowButton)).toBe(false);
    expect(app.shows("text:Waiting for the agent's next step")).toBe(true);
    expect(app.shows("label:Send now: run the tests")).toBe(true);

    // Once the turn is over the steer was not delivered, and nothing interrupts.
    await app.press("text:Harness cannot interrupt");
    await app.press("text:Turn running");
    await app.waitFor("text:Not delivered");
    expect(app.shows(steerButton)).toBe(false);
    expect(app.shows(rowButton)).toBe(false);
  });
}

for (const platform of ["macos", "android"] as const) {
  test(`on ${platform} the steer's button reads it now: the agent takes it in while its tool still waits, and the note and button go`, async () => {
    const app = await open("./session.preview.tsx", { platform });
    await app.type("label:Prompt", "hi");
    await app.press("role:button[Send]");
    await app.waitFor("text:Needs approval");
    await app.type("label:Prompt", "also this");
    await app.press("role:button[Steer the running turn]");
    await app.waitFor("text:Waiting for the agent's next step");
    await app.press(steerButton);
    await app.waitFor("text:steered now: also this");
    expect(app.shows("text:Waiting for the agent's next step")).toBe(false);
    expect(app.shows(steerButton)).toBe(false);
    // Its tool still waits: the turn went on.
    expect(app.shows("role:button[Allow]")).toBe(true);
    await app.press("role:button[Allow]");
    await app.waitFor("role:button[Stop]", { state: "gone" });
  });
}
