import type { HarnessV1StartOptions } from "@ai-sdk/harness";
import { expect, test } from "nsh/test";
import { createHost } from ".";
import { echo, echoHarnesses } from "../harness/echo";
import { until } from "../sync/testing";

test("an idle-capable harness can release its runtime and continue the same chat", async () => {
  const opens: HarnessV1StartOptions[] = [];
  let releases = 0;
  const harness = {
    ...echo,
    idleReleaseMs: 5,
    async doStart(options: HarnessV1StartOptions) {
      opens.push(options);
      const session = await echo.doStart(options);
      return { ...session, async doDestroy() { await session.doDestroy(); releases++; } };
    },
  };
  const host = createHost("idle-test", "desk", { ...echoHarnesses, "claude-code": { harness } });
  const id = await host.createSession("/work");
  try {
    const chat = host.chat(id);
    await host.send(id, "/exit");
    await until(() => releases === 1);
    expect(chat.status).toBe("ready");
    expect(chat.messages.length).toBe(2);
    await host.send(id, "/exit");
    await until(() => chat.status === "ready" && chat.messages.length === 4);
    expect(opens.length).toBe(2);
    expect(opens[1].resumeFrom?.harnessId).toBe("echo");
  } finally {
    await host.removeSession(id);
  }
});
