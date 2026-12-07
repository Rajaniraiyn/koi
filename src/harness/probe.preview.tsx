// Test-only app: exercises the sandbox and transport against the installed CLIs; sends no prompt.
import { mount, signal, Text, View } from "nsh";
import { homedir } from "os";
import { createClaudeCode } from "./claude-code";
import { createCodex } from "./codex";
import { createNshSandbox } from "./sandbox";

const sandbox = createNshSandbox({ workDir: homedir() });
const lines = signal<string[]>([]);
const report = (line: string) => lines.update((all) => [...all, line]);

for (const cli of ["claude", "codex"])
  sandbox.run({ command: `${cli} --version` }).then(({ exitCode, stdout }) => report(`${cli} ${exitCode} ${stdout.trim()}`));

createClaudeCode()
  .models(sandbox)
  .then((models) => report(`models ${models.length}`), (error) => report(`models error ${error}`));

for (const [name, harness] of [["claude", createClaudeCode()], ["codex", createCodex()]] as const)
  harness.health(sandbox).then((health) => report(`health ${name} ${JSON.stringify(health)}`), (error) => report(`health ${name} error ${error}`));

mount(() => <View>{lines().map((line) => <Text>{line}</Text>)}</View>);
