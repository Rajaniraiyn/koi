import { expect, test } from "nsh/test";
import { createHost } from "../host";
import { type Admit, connect, serve } from ".";
import { echoHarnesses, until } from "./testing";
import { loopback } from "./loopback";
import { fakeSystem } from "../host/testing";

const admit: Admit = (secret) => (secret === "424242" ? "token" : undefined);
const image = { mediaType: "image/png", data: "iVBORw0KGgo=", name: "cat.png" };

test("a device's images go with its prompt to the host's agent, and come back in the chat", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  const chat = remote.chat(id);
  await remote.send(id, "", [image]);
  await until(() => chat.messages.length === 2);
  expect(chat.messages[0].parts).toEqual([{ type: "file", mediaType: "image/png", url: "data:image/png;base64,iVBORw0KGgo=", filename: "cat.png" }]);
  expect(remote.sessions()[0].title).toBe("Image");
  await until(() => chat.messages[1].parts.some((part) => part.type === "text" && part.text === `echo: [{"type":"image","data":"iVBORw0KGgo=","mediaType":"image/png"}]`));
});

test("a device's steer takes its images into the running turn: shown while they wait, then the steering message's alone", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  const chat = remote.chat(id);
  await remote.send(id, "hi");
  await until(() => chat.messages.at(-1)?.parts.some((part) => part.type === "tool-bash" && part.state === "approval-requested") ?? false);
  await remote.send(id, "and this", [image]);
  const file = { type: "file", mediaType: "image/png", url: "data:image/png;base64,iVBORw0KGgo=", filename: "cat.png" };
  const waiting = () => chat.messages.at(-1)?.parts.find((part) => part.type === "data-steer");
  await until(() => waiting() !== undefined);
  expect(waiting()).toMatchObject({ data: { text: "and this", files: [file] } });
  expect(remote.sessions()[0].queue).toEqual([]);
  // The echo agent takes it in once its tool is answered, and echoes what it was given.
  await remote.approve(id, "a", "allow");
  await until(() => chat.status === "ready");
  const steered = chat.messages.at(-1)?.parts.find((part) => part.type === "steering-message");
  expect(steered).toMatchObject({ parts: [file, { type: "text", text: "and this" }] });
  const after = waiting();
  expect(after?.type === "data-steer" ? after.data : undefined).toEqual({ text: "and this" });
  expect(chat.messages.at(-1)?.parts.some((part) => part.type === "text" && part.text === `steered: [{"type":"text","text":"and this"},{"type":"image","data":"iVBORw0KGgo=","mediaType":"image/png"}]`)).toBe(true);
});

test("a host refuses images past the limits", async () => {
  const host = createHost("desk", "desk", echoHarnesses);
  const id = await host.createSession("/work");
  const refused = (images: (typeof image)[]) => host.send(id, "hi", images).then(() => "", (error) => error.message);
  expect(await refused(Array(5).fill(image))).toBe("A prompt takes at most 4 attachments");
  expect(await refused([{ ...image, mediaType: "image/anything;invalid" }])).toBe("cat.png has an invalid media type");
  expect(await refused([{ ...image, data: "A".repeat(7_000_000) }])).toBe("cat.png is over 5 MB");
});

test("a paired device's document is readable on the harness machine and is removed with the session", async () => {
  const machine = fakeSystem({ home: "/far/home" });
  const host = createHost("document-host", "desk", echoHarnesses, machine.system);
  const [here, there] = loopback();
  serve(host, here, admit);
  const remote = await connect(there, "424242");
  const id = await remote.createSession("/work");
  const document = { name: "notes.txt", mediaType: "text/plain", data: btoa("Keep the original bytes.") };
  const chat = remote.chat(id);
  await remote.send(id, "Read my notes", [document]);
  await until(() => chat.messages.length === 2 && machine.files.size === 1);
  const [[path, bytes]] = [...machine.files];
  expect(path).toMatch(/^\/far\/home\/\.koi\/attachments\/[\w-]+-notes\.txt$/);
  expect(new TextDecoder().decode(bytes)).toBe("Keep the original bytes.");
  expect(chat.messages[0].parts[0]).toMatchObject({ type: "file", filename: "notes.txt", mediaType: "text/plain" });
  await until(() => chat.messages[1].parts.some((part) => part.type === "text" && part.text.includes(`file://${path}`)));
  await remote.removeSession(id);
  await until(() => machine.files.size === 0);
});
