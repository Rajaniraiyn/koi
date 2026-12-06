// A test-only app: an index of the files another machine lists (`fileIndex`), searched and listed; the lines say what
// it answered. It reads no folder. No agent runs.
import { mount, signal, Text, View } from "nsh";
import { fileIndex } from "./find";

const found = signal("searching");
const listed = signal("");
const replaced = signal("");

async function ask() {
  const index = fileIndex([
    { path: "src/app.ts", status: "M" },
    { path: "src/ui/panel.tsx" },
    { path: "docs/README.md", status: "U" },
    { path: "docs/guide.md", status: "U" },
    { path: "README.md" },
  ]);
  // A typo is forgiven; "app" matched at 4..6 of "src/app.ts".
  const matches = await index.find("pannel");
  found.set(matches.map((match) => match.path).join(" ; "));
  const app = await index.find("app");
  listed.set(
    `${app.map((match) => `${match.path} [${match.indices?.join(",")}]`).join(" ; ")} / ${(await index.list(""))
      .map((entry) => `${entry.name}${entry.folder ? "/" : ""}${entry.status ?? ""}`)
      .join(" ")}`,
  );
  index.set([{ path: "new/thing.rs" }]);
  replaced.set(`${(await index.find("thing")).map((match) => match.path).join(" ; ")} ${(await index.find("app")).length}`);
}
ask().catch((error) => found.set(`failed ${error.code ?? ""} ${error.message}`));

mount(() => (
  <View>
    <Text>{`Typo: ${found()}`}</Text>
    <Text>{`Listed: ${listed()}`}</Text>
    <Text>{`Replaced: ${replaced()}`}</Text>
  </View>
));
