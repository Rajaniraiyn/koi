import { expect, test } from "nsh/test";
import { echoHarnesses, until } from "../sync/testing";
import { createHost } from ".";
import { errorText } from "./transport";

test("a failed tool's error is a short message, never its data", () => {
  expect(errorText("String to replace not found in file.")).toBe("String to replace not found in file.");
  expect(errorText({ error: "Connection closed" })).toBe("Connection closed");
  expect(errorText({ message: "Timed out" })).toBe("Timed out");
  expect(errorText({ output: "# tsllvm", exitCode: 2, status: "failed" })).toBe("The tool failed");
  expect(errorText(["a"])).toBe("The tool failed");
  expect(errorText("  ")).toBe("The tool failed");
});

test("a call the user denied ends as the SDK's denied call, not as a failed one", async () => {
  const host = createHost("desk", echoHarnesses);
  const id = await host.createSession("/work");
  const chat = host.chat(id);
  await host.send(id, "hi");
  const bash = () => chat.messages.at(-1)?.parts.find((part) => part.type === "tool-bash");
  await until(() => bash()?.state === "approval-requested");
  await host.approve(id, "a", "deny");
  await until(() => chat.status === "ready");
  expect(bash()?.state).toBe("output-denied");
});
