import { expect, test } from "nsh/test";
import { codexMentions } from "./mentions";

test("Codex takes file mentions as bare paths, quoted with spaces; subagents and names stay as written", () => {
  expect(codexMentions('look at @src/a.ts and @"my notes/b.md" then ask @agent-Explore, thanks @raj')).toBe('look at src/a.ts and "my notes/b.md" then ask @agent-Explore, thanks @raj');
});
