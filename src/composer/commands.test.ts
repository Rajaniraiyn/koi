import { expect, test } from "nsh/test";
import type { SlashCommand } from "../host";
import { commandDecorations, commandsIn, mayHoldCommand } from "./commands";
import { docOf } from "./mentions";

const offered: SlashCommand[] = [
  { name: "review", argumentHint: "[focus]", kind: "command" },
  { name: "compact", kind: "builtin" },
];
const commands = new Map(offered.map((each) => [each.name, each]));

test("a command the agent offers is marked where a word starts, anywhere in the text; other slashes are text", () => {
  // A chip and code count one position per chip and character, a paragraph two more, as ProseMirror counts.
  const { spans } = commandsIn(docOf("fix @src/a.ts /review and /compact\n`/review` a/review /nope /compact"), commands);
  expect(spans.map(({ from, to, command }) => [from, to, command.name])).toEqual([
    [7, 14, "review"],
    [19, 27, "compact"],
    [52, 60, "compact"],
  ]);
});

test("a command's argument hint shows after it while the caret waits there with no argument, and goes once one is typed", () => {
  const picked = docOf("please /review ");
  // The caret after the space the pick inserted: the hint at the line's end.
  expect(commandsIn(picked, commands, 16).hint).toEqual({ at: 16, text: "[focus]" });
  // Right after the name, it keeps a space from it.
  expect(commandsIn(docOf("/review"), commands, 8).hint).toEqual({ at: 8, text: " [focus]" });
  // An argument typed, the caret before the command, a selection, or a command without one: no hint.
  expect(commandsIn(docOf("/review auth"), commands, 13).hint).toBeUndefined();
  expect(commandsIn(picked, commands, 3).hint).toBeUndefined();
  expect(commandsIn(picked, commands).hint).toBeUndefined();
  expect(commandsIn(docOf("/compact "), commands, 10).hint).toBeUndefined();
  expect(commandDecorations(commandsIn(picked, commands, 16).spans)).toEqual([{ from: 8, to: 15, kind: "inline", attrs: { class: "rounded-xs bg-primary/15 text-primary" } }]);
});

test("only text with a `/` starting a word asks the agent for its commands", () => {
  expect(mayHoldCommand("see /review")).toBe(true);
  expect(mayHoldCommand("a/b and c /")).toBe(false);
});
