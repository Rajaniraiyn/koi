// A test-only app: a real shell of this machine in a pseudo-terminal
// (`koi-pty`), told to print a sum and exit; the lines say what it printed and
// how it ended. No agent runs.
import { mount, signal, Text, View } from "nsh";
import { homedir } from "os";
import { canSpawn, spawnShell } from "./pty";

const output = signal("");
const exit = signal("running");

spawnShell(homedir(), 100, 30).then(
  (pty) => {
    pty.onData((data) => output.update((all) => all + data));
    pty.onExit((code) => exit.set(`exited ${code}`));
    pty.write("echo koi-$((40 + 2)) $COLUMNS; exit 7\r");
  },
  (error) => exit.set(`failed ${error.code ?? ""} ${error.message}`),
);

mount(() => (
  <View>
    <Text>{`Can spawn ${canSpawn}`}</Text>
    <Text>{exit()}</Text>
    <Text>{output().includes("koi-42 100") ? "Printed the sum" : "Nothing yet"}</Text>
  </View>
));
