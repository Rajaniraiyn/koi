// An AI SDK sandbox on nsh's own runtime: files through `fs/promises`,
// processes through `process.spawn`, reaching only what `nsh.json` grants.
// There is no shell: commands are split into arguments here, and nsh passes
// no environment variables to children.
import * as fs from "fs/promises";
import { spawn as spawnChild } from "process";
import type {
  Experimental_SandboxProcess as SandboxProcess,
  Experimental_SandboxSession as SandboxSession,
  Experimental_SandboxSpawnOptions as SpawnOptions,
  Experimental_SandboxSpawnOptionsWithStdin as SpawnWithStdin,
  Experimental_SandboxSpawnOptionsWithoutStdin as SpawnWithoutStdin,
  Experimental_WritableSandboxProcess as WritableProcess,
} from "@ai-sdk/provider-utils";

const encoder = new TextEncoder();

export function createNshSandbox({ workDir }: { workDir: string }) {
  const at = (path: string) => (path.startsWith("/") ? path : `${workDir}/${path}`);
  const orNull = <T>(read: Promise<T>) => read.catch(() => null);

  // With `stdin`, the process takes input (`WritableProcess`); without, it has none.
  function spawn(options: SpawnWithStdin): Promise<WritableProcess>;
  function spawn(options: SpawnWithoutStdin): Promise<SandboxProcess>;
  function spawn(options: SpawnOptions): Promise<SandboxProcess | WritableProcess>;
  async function spawn({ command, workingDirectory, stdin, abortSignal }: SpawnOptions): Promise<SandboxProcess | WritableProcess> {
    const [program, ...args] = splitCommand(command);
    // A process lives until it exits or is killed (`kill`, `abortSignal`), whoever asked for it. nsh kills a child with
    // the reactive owner it was spawned under (or the module's run, under hot reload): spawned a job later, it has none.
    // Else a server shared by every session (Codex's app-server) would die with whichever view first needed it.
    await Promise.resolve();
    // nsh splits output into lines natively; each chunk is one line, `\n` restored.
    const child = spawnChild(program, args, { cwd: at(workingDirectory ?? workDir), stdin: stdin ? "pipe" : "null", lines: true });
    let exited = false;
    const exit = new Promise<{ exitCode: number }>((resolve) => child.on("exit", ({ code }) => ((exited = true), resolve({ exitCode: code ?? 1 }))));
    const output = (event: "stdout" | "stderr") => {
      let open = true; // until the process exits or the reader cancels
      return new ReadableStream<Uint8Array>({
        start(controller) {
          child.on(event, (line) => open && controller.enqueue(encoder.encode(`${line}\n`)));
          exit.then(() => open && ((open = false), controller.close()));
        },
        cancel: () => void (open = false),
      });
    };
    const kill = async () => void (exited || child.kill());
    abortSignal?.addEventListener("abort", kill, { once: true });
    const process: SandboxProcess = { pid: child.pid, stdout: output("stdout"), stderr: output("stderr"), wait: () => exit, kill };
    if (!stdin) return process;
    const input = new TextDecoderStream();
    input.readable.pipeTo(new WritableStream({ write: (text) => child.write(text), close: () => child.end() }));
    return { ...process, stdin: input.writable };
  }

  return {
    description: `nsh sandbox in ${workDir}`,
    readFile: ({ path }) => orNull(fs.readFile(at(path)).then((bytes) => new Response(bytes).body)),
    readBinaryFile: ({ path }) => orNull(fs.readFile(at(path))),
    readTextFile: ({ path, startLine, endLine }) =>
      orNull(fs.readFile(at(path), "utf8")).then((text) =>
        text === null || (startLine === undefined && endLine === undefined) ? text : text.split("\n").slice((startLine ?? 1) - 1, endLine).join("\n"),
      ),
    writeFile: async ({ path, content }) => fs.writeFile(at(path), await new Response(content).bytes()),
    writeBinaryFile: ({ path, content }) => fs.writeFile(at(path), content),
    writeTextFile: ({ path, content }) => fs.writeFile(at(path), content),
    stat: ({ path }) =>
      orNull(fs.stat(at(path))).then((stats) => stats && { type: stats.isFile() ? "file" : stats.isDirectory() ? "directory" : "other", size: stats.size }),
    listDirectory: ({ path }) =>
      orNull(fs.readdir(at(path), { withFileTypes: true })).then(
        (entries) => entries?.map((entry) => ({ name: entry.name, type: entry.isDirectory() ? "directory" : "file" })) ?? null,
      ),
    deleteFile: ({ path }) => fs.unlink(at(path)).then(() => true, () => false),
    spawn,
    async run({ maxOutputLength, ...options }) {
      const child = await spawn(options);
      const [stdout, stderr, { exitCode }] = await Promise.all([collect(child.stdout, maxOutputLength), collect(child.stderr, maxOutputLength), child.wait()]);
      if (maxOutputLength === undefined) return { exitCode, stdout: stdout.text, stderr: stderr.text };
      return { exitCode, stdout: stdout.text, stderr: stderr.text, stdoutLength: stdout.length, stderrLength: stderr.length };
    },
  } satisfies SandboxSession;
}

/** A process's output as text, the first `max` UTF-16 units of it (all, with none); the rest is read and dropped, and `length` is all of it. */
async function collect(output: ReadableStream<Uint8Array>, max?: number) {
  let text = "";
  let length = 0;
  for await (const chunk of output.pipeThrough(new TextDecoderStream())) {
    length += chunk.length;
    if (max === undefined) text += chunk;
    else if (text.length < max) text += chunk.slice(0, max - text.length);
  }
  return { text, length };
}

/** A sandbox process's output as lines: one per chunk from this sandbox, split here for any other. */
export async function* lines(output: ReadableStream<Uint8Array>) {
  let rest = "";
  for await (const text of output.pipeThrough(new TextDecoderStream())) {
    const split = (rest + text).split("\n");
    rest = split.pop() ?? "";
    yield* split.filter(Boolean);
  }
  if (rest) yield rest;
}

/** Splits a POSIX shell command into its arguments, refusing what only a shell could run. */
export function splitCommand(command: string): string[] {
  const args: string[] = [];
  let current: string | undefined;
  for (let i = 0; i < command.length; i++) {
    const char = command[i];
    if (char === "'") {
      const end = command.indexOf("'", i + 1);
      if (end < 0) throw new Error(`Unclosed quote in: ${command}`);
      current = (current ?? "") + command.slice(i + 1, end);
      i = end;
    } else if (char === '"') {
      current ??= "";
      for (i++; i < command.length && command[i] !== '"'; i++) {
        if (command[i] === "\\" && '"\\$`'.includes(command[i + 1])) i++;
        current += command[i];
      }
    } else if (char === "\\") current = (current ?? "") + command[++i];
    else if (/\s/.test(char)) {
      if (current !== undefined) args.push(current);
      current = undefined;
    } else if ("|&;<>()$`*?".includes(char)) throw new Error(`The nsh sandbox runs no shell, so it cannot run: ${command}`);
    else current = (current ?? "") + char;
  }
  return current === undefined ? args : [...args, current];
}

/** Quotes arguments into a command `splitCommand` reads back unchanged. */
export const joinCommand = (argv: string[]) => argv.map((arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`)).join(" ");
