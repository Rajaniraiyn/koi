import { expect, open, test } from "nsh/test";

const desktop = { platform: "linux", width: 900, height: 700 } as const;
const preview = "./add-machine.preview.tsx";

test("a Koi on the network is paired with its address and code, and the dialog closes", async () => {
  const app = await open(preview, desktop);
  await app.waitFor("label:Add a machine");
  await app.type("label:Address", "192.168.1.20:7650");
  expect(app.enabled("role:button[Connect]")).toBe(false);
  await app.type("label:Pairing code", "123456");
  await app.press("role:button[Connect]");
  await app.waitFor("text:/calls: pair 192.168.1.20:7650 123456/");
  await app.waitFor("text:closed");
});

test("a pairing that fails says why, and keeps what was typed", async () => {
  const app = await open(preview, desktop);
  await app.type("label:Address", "bad:1");
  await app.type("label:Pairing code", "111");
  await app.press("role:button[Connect]");
  await app.waitFor("text:That code is not right");
  expect(app.value("label:Address")).toBe("bad:1");
  expect(app.shows("text:open")).toBe(true);
});

test("an SSH machine with Koi running on it offers that Koi first, and its claude and codex from here as the alternative", async () => {
  const app = await open(preview, desktop);
  await app.press("text:SSH");
  // The hosts of ~/.ssh/config are listed; choosing one asks whether Koi runs there.
  await app.waitFor("label:devbox");
  await app.press("label:devbox");
  await app.waitFor("text:Koi runs on devbox.");
  expect(app.accessibility("label:Use the Koi running there")?.selected).toBe(true);
  expect(app.shows("label:Use its claude and codex from here")).toBe(true);
  await app.press("role:button[Add]");
  await app.waitFor("text:/calls: probe devbox; add devbox koi/");
  await app.waitFor("text:closed");
});

test("an SSH machine without Koi offers only its programs from here, and a typed destination is probed on Continue", async () => {
  const app = await open(preview, desktop);
  await app.press("text:SSH");
  await app.type("label:SSH destination", "me@plain");
  await app.press("role:button[Continue]");
  await app.waitFor("text:Koi does not run on me@plain.");
  expect(app.shows("label:Use the Koi running there")).toBe(false);
  expect(app.accessibility("label:Use its claude and codex from here")?.selected).toBe(true);
  await app.press("role:button[Add]");
  await app.waitFor("text:/add me@plain system/");
});

test("an SSH machine that cannot be reached says so under the fields, and is not added", async () => {
  const app = await open(preview, desktop);
  await app.press("text:SSH");
  await app.type("label:SSH destination", "broken");
  await app.press("role:button[Continue]");
  await app.waitFor("text:Could not reach broken");
  expect(app.shows("role:button[Add]")).toBe(false);
});

test("a phone pairs with a Koi only: no SSH way is offered", async () => {
  const app = await open(preview, { platform: "ios" });
  await app.waitFor("label:Add a machine");
  expect(app.shows("text:SSH")).toBe(false);
  expect(app.shows("label:Address")).toBe(true);
});
