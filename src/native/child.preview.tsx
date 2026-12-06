// A test-only app: a real program of this machine on pipes (`koi-pty`'s Child), printing on both streams, reading a
// line we write and exiting with a status; the lines say what arrived and how it ended. No agent runs.
import { mount, signal, Text, View } from "nsh";
import { homedir } from "os";
import { spawnChild } from "./child";
import { canSpawn } from "./pty";

const stdout = signal<string[]>([]);
const stderr = signal<string[]>([]);
const exit = signal("running");

spawnChild("sh", ["-c", 'echo one; echo oops >&2; read line; echo "got $line auth=${SSH_AUTH_SOCK:-none}"; exit 3'], homedir()).then(
  (child) => {
    child.onLine("stdout", (line) => stdout.update((all) => [...all, line]));
    child.onLine("stderr", (line) => stderr.update((all) => [...all, line]));
    child.onExit((code) => exit.set(`exited ${code}`));
    child.write("hello\n");
  },
  (error) => exit.set(`failed ${error.code ?? ""} ${error.message}`),
);

mount(() => (
  <View>
    <Text>{`Can spawn ${canSpawn}`}</Text>
    <Text>{`Out: ${stdout().join(" | ")}`}</Text>
    <Text>{`Err: ${stderr().join(" | ")}`}</Text>
    <Text>{exit()}</Text>
  </View>
));
