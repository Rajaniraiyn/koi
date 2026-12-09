import { expect, test } from "nsh/test";
import { deferred } from "../lib/deferred";
import { promptRecall, type RecallPrompt } from "./recall";

test("late prompt text does not replace edits made while history is loading", async () => {
  let draft = "";
  const text = deferred<string>();
  const history: RecallPrompt[] = [{ text: () => text.promise }];
  const recall = promptRecall({ history: () => history, draft: () => draft, show: (next) => { draft = next; } });

  recall.recall(-1);
  draft = "new draft";
  text.resolve("old prompt");
  await text.promise;
  expect(draft).toBe("new draft");
  expect(recall.walking()).toBeUndefined();
});
