// A test-only app: a small workspace written in the home folder (a folder,
// one its `.ignore` leaves out, a hidden one), searched with `koi-find`; the lines say
// what was found. No agent runs.
import { mount, signal, Text, View } from "nsh";
import { mkdir, rmdir, unlink, writeFile } from "fs/promises";
import { homedir } from "os";
import { canFind, findFiles } from "./index";

const root = `${homedir()}/koi-find-preview-${Date.now()}`;
const files: [string, string][] = [["src/app.ts", ""], ["dist/app.js", ""], [".hidden/app.yml", ""], [".ignore", "dist/\n"]];
const found = signal("searching");

async function search() {
  for (const [path, text] of files) {
    await mkdir(`${root}/${path.slice(0, Math.max(0, path.lastIndexOf("/")))}`, { recursive: true });
    await writeFile(`${root}/${path}`, text);
  }
  try {
    const matches = await findFiles(root, "app");
    found.set(matches.map((match) => `${match.path} [${match.indices?.join(",")}]`).join(" ; "));
  } finally {
    for (const [path] of files) await unlink(`${root}/${path}`);
    for (const folder of ["src", "dist", ".hidden", ""]) await rmdir(`${root}/${folder}`);
  }
}
if (canFind) search().catch((error) => found.set(`failed ${error.code ?? ""} ${error.message}`));

mount(() => (
  <View>
    <Text>{`Can find ${canFind}`}</Text>
    <Text>{`Found: ${found()}`}</Text>
  </View>
));
