// AI SDK sandbox on nsh: `fs/promises` and koi-pty's children, limited to what `nsh.json` grants.
// Claude Code needs the granted USER variable to find its login in the macOS Keychain.
// Children are koi-pty's, not nsh's `process.spawn`: on Windows that starts no `.cmd` (npm installs Claude Code and
// Codex as `claude.cmd` and `codex.cmd`), and it wants a write grant for the workspace (a project on `D:`).
// TODO(nsh#4852): back to `process.spawn` once it runs them.
import * as fs from "fs/promises";
import { spawnChild } from "../native/child";
import type {
  Experimental_SandboxProcess as SandboxProcess,
  Experimental_SandboxSession as SandboxSession,
  Experimental_SandboxSpawnOptions as SpawnOptions,
  Experimental_SandboxSpawnOptionsWithStdin as SpawnWithStdin,
  Experimental_SandboxSpawnOptionsWithoutStdin as SpawnWithoutStdin,
  Experimental_WritableSandboxProcess as WritableProcess,
} from "@ai-sdk/provider-utils";

// The one place that names the AI SDK's experimental sandbox API.
export type { SandboxProcess, SandboxSession, SpawnOptions, SpawnWithStdin, SpawnWithoutStdin, WritableProcess };

const encoder = new TextEncoder();

const elsewhere = new WeakSet<object>();
/** Marks `sandbox` as one whose processes run on another machine than this one. */
export const onAnotherMachine = <Sandbox extends object>(sandbox: Sandbox) => (elsewhere.add(sandbox), sandbox);
/** Whether `sandbox` runs its processes on another machine, which cannot reach this machine's loopback. */
export const isOnAnotherMachine = (sandbox: object) => elsewhere.has(sandbox);

export function createNshSandbox({ workDir }: { workDir: string }) {
  // Absolute: `/…`, and on Windows `C:\…`, `C:/…` or `\\server\share`.
  const at = (path: string) => (/^([a-zA-Z]:)?[\\/]/.test(path) ? path : `${workDir}/${path}`);
  /** A file that cannot be read (missing, a folder, no access) reads as absent, which the sandbox contract allows. */
  const orNull = <T>(read: Promise<T>) => read.catch(() => null);

  function spawn(options: SpawnWithStdin): Promise<WritableProcess>;
  function spawn(options: SpawnWithoutStdin): Promise<SandboxProcess>;
  function spawn(options: SpawnOptions): Promise<SandboxProcess | WritableProcess>;
  async function spawn({ command, workingDirectory, stdin, abortSignal }: SpawnOptions): Promise<SandboxProcess | WritableProcess> {
    abortSignal?.throwIfAborted();
    const [program, ...args] = splitCommand(command);
    // Started a job later, owned by no view, so a shared server (Codex's app-server) outlives the first one.
    const child = await spawnChild(program, args, at(workingDirectory ?? workDir));
    // Without input it reads end of file at once, as from a closed stdin.
    if (!stdin) child.end();
    let exited = false;
    const exit = new Promise<{ exitCode: number }>((resolve) => child.onExit((code) => ((exited = true), resolve({ exitCode: code ?? 1 }))));
    const output = (event: "stdout" | "stderr") => {
      let open = true; // until the process exits or the reader cancels
      return new ReadableStream<Uint8Array>({
        start(controller) {
          // Output comes as lines; `\n` is restored per line.
          child.onLine(event, (line) => open && controller.enqueue(encoder.encode(`${line}\n`)));
          exit.then(() => open && ((open = false), controller.close()));
        },
        cancel: () => void (open = false),
      });
    };
    const kill = async () => void (exited || child.kill());
    if (abortSignal?.aborted) void kill();
    else if (abortSignal && !exited) {
      abortSignal.addEventListener("abort", kill, { once: true });
      void exit.then(() => abortSignal.removeEventListener("abort", kill));
    }
    const process: SandboxProcess = { stdout: output("stdout"), stderr: output("stderr"), wait: () => exit, kill };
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
      return collectProcessOutput(await spawn(options), maxOutputLength);
    },
  } satisfies SandboxSession;
}

/** Drains both streams while the process runs, optionally retaining only a prefix of each. */
export async function collectProcessOutput(child: SandboxProcess, maxOutputLength?: number) {
  const [stdout, stderr, { exitCode }] = await Promise.all([collect(child.stdout, maxOutputLength), collect(child.stderr, maxOutputLength), child.wait()]);
  if (maxOutputLength === undefined) return { exitCode, stdout: stdout.text, stderr: stderr.text };
  return { exitCode, stdout: stdout.text, stderr: stderr.text, stdoutLength: stdout.length, stderrLength: stderr.length };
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
