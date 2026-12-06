import { expect, test } from "nsh/test";
import { titleOf } from ".";

test("a title is the first line as plain text: no Markdown links, code ticks, emphasis or markers", () => {
  expect(titleOf("Read [README.md](README.md) and **fix** the `build`\nmore")).toBe("Read README.md and fix the build");
  expect(titleOf("## Why does _login_ fail on ~~Safari~~ <https://example.com>?")).toBe("Why does login fail on Safari https://example.com?");
  expect(titleOf("- [ ] check ![logo](a.png) in *src*")).toBe("check logo in src");
  // Words with marks inside, as typed.
  expect(titleOf("rename snake_case_name and 2*3*4")).toBe("rename snake_case_name and 2*3*4");
});
