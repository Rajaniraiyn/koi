import { expect, test } from "nsh/test";
import { createHost, type Host } from "../host";
import { echo, echoHarnesses } from "../harness/echo";
import { until } from "../sync/testing";
import { applies, registry } from "./commands";
import { shown } from "./nav";

// The command applies to the shown session by what its harness declares and by its state, never by the harness's name.
test("Compact conversation applies to an idle session whose harness declares compaction, and to no other", async () => {
  // The commands read each agent's declaration (Claude Code's, Codex's and OpenCode's real ones); the host runs echoes.
  const host: Host = createHost("compact-command", "desk", { ...echoHarnesses, opencode: { harness: echo } });
  const command = registry.find(({ id }) => id === "compact");
  if (!command) throw new Error("no compact command");
  const id = await host.createSession("/work");
  const other = await host.createSession("/work");
  try {
    shown.set({ host, id });
    // Nothing said yet: nothing to compact.
    expect(applies(command)).toBe(false);
    await host.send(id, "/exit");
    await until(() => host.sessions().find((session) => session.id === id)?.status === "ready" && host.chat(id).messages.length === 2);
    expect(applies(command)).toBe(true);
    // The same conversation on a harness that declares nothing (OpenCode's ACP agent).
    await host.setAgent(other, "opencode");
    await host.send(other, "/exit");
    await until(() => host.sessions().find((session) => session.id === other)?.status === "ready" && host.chat(other).messages.length === 2);
    shown.set({ host, id: other });
    expect(applies(command)).toBe(false);
    // A running turn is not compacted.
    shown.set({ host, id });
    await host.send(id, "hello");
    await until(() => host.sessions().find((session) => session.id === id)?.status === "streaming");
    expect(applies(command)).toBe(false);
    await host.stop(id);
  } finally {
    shown.set(undefined);
    await host.removeSession(id);
    await host.removeSession(other);
  }
});
