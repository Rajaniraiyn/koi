import { expect, open, test } from "nsh/test";
import { until } from "../sync/testing";
import { look } from "./tool-views";
import { sizeLabel } from "./tool-body";

test("a call with a body kept apart draws its preview, and opened reads the whole output in its place", async () => {
  const app = await open("./tool-body.preview.tsx", { platform: "macos", height: 600 });
  await app.press("role:button[make all]");
  // The preview is there at once, with what is left out.
  await app.waitFor("text:Showing the start of 90 KB. Loading the rest…");
  expect(app.shows("label:Command output")).toBe(true);
  await until(() => app.texts().some((text) => text.includes("THE WHOLE OUTPUT IS IN")));
  expect(app.shows("text:Showing the start of")).toBe(false);
});

test("a call without one keeps its own detail, and a size reads as KB or MB", () => {
  const plain = look({ type: "tool-bash", toolCallId: "a", state: "output-available", input: { command: "ls" }, output: { stdout: "one", stderr: "", interrupted: false } });
  expect(plain.detail).toBeDefined();
  expect(sizeLabel(90_000)).toBe("90 KB");
  expect(sizeLabel(1_400_000)).toBe("1.4 MB");
  expect(sizeLabel(10)).toBe("1 KB");
});
