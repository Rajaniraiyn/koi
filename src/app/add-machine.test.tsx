import { expect, open, test } from "nsh/test";
import { desktop, phone } from "../forms";
import { pairUrl } from "../host/pairing";

const preview = "./add-machine.preview.tsx";

test("pasting a scanned pairing link fills both fields and waits for Connect", async () => {
  const app = await open(preview, phone.android);
  const address = "192.168.1.20:7650";
  const code = "012345";
  await app.paste("label:Address", { text: pairUrl({ address, code }) });
  expect(app.value("label:Address")).toBe(address);
  expect(app.value("label:Pairing code")).toBe(code);
  expect(app.shows("text:/pair 192/")).toBe(false);
  await app.press("role:button[Connect]");
  await app.waitFor("text:/calls: pair 192.168.1.20:7650 012345/");
  await app.waitFor("text:closed");
});

test("an invalid pasted pairing link shows an error and leaves manual entry available", async () => {
  const app = await open(preview, phone.android);
  await app.paste("label:Address", { text: pairUrl({ address: "host:7650/path", code: "012345" }) });
  await app.waitFor("text:This pairing link is invalid.");
  expect(app.enabled("role:button[Connect]")).toBe(false);
  await app.clear("label:Address");
  await app.type("label:Address", "192.168.1.20:7650");
  await app.type("label:Pairing code", "012345");
  expect(app.enabled("role:button[Connect]")).toBe(true);
});

test("a pairing link delivered by the system opens the prefilled form when the machine is unreachable", async () => {
  const app = await open("../../app.tsx", phone.android);
  const address = "127.0.0.1:1";
  const code = "000000";
  await app.openWithUrl(pairUrl({ address, code }));
  await app.waitFor("text:/Couldn.t reach Koi at 127.0.0.1:1/");
  expect(app.value("label:Address")).toBe(address);
  expect(app.value("label:Pairing code")).toBe(code);
});

test("a Koi on the network is paired with its address and code, and the dialog closes", async () => {
  const app = await open(preview, desktop.linux);
  await app.waitFor("label:Add a machine");
  expect(app.shows("label:Add a machine sheet height")).toBe(false);
  await app.type("label:Address", "192.168.1.20:7650");
  expect(app.enabled("role:button[Connect]")).toBe(false);
  await app.type("label:Pairing code", "123456");
  await app.press("role:button[Connect]");
  await app.waitFor("text:/calls: pair 192.168.1.20:7650 123456/");
  await app.waitFor("text:closed");
});

test("a pairing that fails says why, and keeps what was typed", async () => {
  const app = await open(preview, desktop.linux);
  await app.type("label:Address", "bad:1");
  await app.type("label:Pairing code", "111");
  await app.press("role:button[Connect]");
  await app.waitFor("text:That code is not right");
  expect(app.value("label:Address")).toBe("bad:1");
  expect(app.shows("text:open")).toBe(true);
});

test("a pairing that finishes after dismissal leaves a reopened form alone", async () => {
  const app = await open(preview, { ...desktop.linux, clock: {} });
  await app.type("label:Address", "slow:1");
  await app.type("label:Pairing code", "123456");
  await app.press("role:button[Connect]");
  await app.waitFor("role:button[Connecting…]");
  await app.press("role:button[Cancel]");
  await app.press("role:button[Reopen]");
  await app.clear("label:Address");
  await app.type("label:Address", "new:2");
  await app.clock?.fastForward(1000);
  await app.waitFor("role:button[Connect]");
  expect(app.value("label:Address")).toBe("new:2");
  expect(app.shows("text:open")).toBe(true);
});

test("an SSH machine with Koi running on it offers that Koi first, and its claude and codex from here as the alternative", async () => {
  const app = await open(preview, desktop.linux);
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
  const app = await open(preview, desktop.linux);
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
  const app = await open(preview, desktop.linux);
  await app.press("text:SSH");
  await app.type("label:SSH destination", "broken");
  await app.press("role:button[Continue]");
  await app.waitFor("text:Could not reach broken");
  expect(app.shows("role:button[Add]")).toBe(false);
});

test("a phone pairs with a Koi only: no SSH way is offered", async () => {
  const app = await open(preview, phone.ios);
  await app.waitFor("label:Add a machine sheet height");
  expect(app.shows("text:SSH")).toBe(false);
  expect(app.shows("label:Address")).toBe(true);
  await app.drag("label:Add a machine sheet height", { x: 0, y: 600 });
  await app.waitFor("text:closed");
});

test("Android Back dismisses the machine sheet", async () => {
  const app = await open(preview, phone.android);
  await app.waitFor("label:Add a machine sheet height");
  await app.back();
  await app.waitFor("text:closed");
});

test("a phone in a wide viewport opens a dialog", async () => {
  const app = await open(preview, { ...phone.ios, width: phone.ios.height, height: phone.ios.width });
  await app.waitFor("label:Address");
  expect(app.shows("label:Add a machine sheet height")).toBe(false);
});

test("a narrow desktop opens a dialog with a pointer and a sheet when opened by touch", async () => {
  const app = await open(preview, { ...desktop.linux, width: 470 });
  await app.waitFor("label:Address");
  expect(app.shows("label:Add a machine sheet height")).toBe(false);
  await app.press("role:button[Cancel]");
  await app.press("role:button[Reopen]");
  await app.waitFor("label:Add a machine sheet height");
  await app.setViewport(1000, 350);
  expect(app.shows("label:Add a machine sheet height")).toBe(true);
  await app.press("text:SSH");
  await app.type("label:SSH destination", "me@plain");
  await app.press("role:button[Continue]");
  await app.waitFor("text:Koi does not run on me@plain.");
  expect(app.layout("role:button[Add]")?.clipped).toBe(false);
  await app.press("role:button[Add]");
  await app.waitFor("text:closed");
});
