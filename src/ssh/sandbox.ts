// An AI SDK sandbox on an SSH machine, as src/harness/sandbox.ts is on this one: what the agents' CLIs, git and the
// host's file views go through, unchanged. Processes run through the far machine's `sh` (a command is shell text
// there, as the harnesses join it), files cross as base64 lines over ordinary commands (`base64`, `test`, `wc`), so
// the machine needs nothing but a POSIX shell and its core utilities, GNU or BSD.
import type {
  Experimental_SandboxProcess as SandboxProcess,
  Experimental_SandboxSession as SandboxSession,
  Experimental_SandboxSpawnOptions as SpawnOptions,
  Experimental_SandboxSpawnOptionsWithStdin as SpawnWithStdin,
  Experimental_SandboxSpawnOptionsWithoutStdin as SpawnWithoutStdin,
  Experimental_WritableSandboxProcess as WritableProcess,
} from "@ai-sdk/provider-utils";
import type { ChildStream } from "../native/child";
import { finished, type SshLink } from "./link";
import { fromNulLine, nulAsLines, quote, script, tiedToChannel } from "./remote";

const encoder = new TextEncoder();

/** The sandbox of the machine `link` reaches, relative paths and commands from `home`. */
export function sshSandbox(link: SshLink, home: string) {
  const at = (path: string) => (path.startsWith("/") ? path : `${home}/${path}`);
  /** Runs `command` with `sh` there, from `home`, given `input` (its input closed after) or none. */
  const sh = async (command: string, input = "") => {
    const child = await link.exec(["sh", "-c", command], { cwd: home });
    if (input) child.write(input);
    child.end();
    return finished(child);
  };
  const failed = (what: string, { stderr }: { stderr: string[] }) => new Error(stderr.join("\n").trim() || what);

  // With `stdin`, the process takes input (`WritableProcess`); without, it is tied to its channel, which keeps it from
  // outliving its ssh (its input is the channel's, left open and unwritten).
  function spawn(options: SpawnWithStdin): Promise<WritableProcess>;
  function spawn(options: SpawnWithoutStdin): Promise<SandboxProcess>;
  function spawn(options: SpawnOptions): Promise<SandboxProcess | WritableProcess>;
  async function spawn({ command, workingDirectory, env, stdin, abortSignal }: SpawnOptions): Promise<SandboxProcess | WritableProcess> {
    const child = await link.exec(["sh", "-c", script(stdin ? command : tiedToChannel(command), { env })], { cwd: at(workingDirectory ?? home) });
    const process = sandboxProcess(child);
    abortSignal?.addEventListener("abort", () => void process.kill(), { once: true });
    if (!stdin) return process;
    const input = new TextDecoderStream();
    input.readable.pipeTo(new WritableStream({ write: (text) => child.write(text), close: () => child.end() }));
    return { ...process, stdin: input.writable };
  }

  async function readFile({ path }: { path: string }): Promise<ReadableStream<Uint8Array> | null> {
    // `ok` first, so a file that is not there (or not readable) is told apart from an empty one.
    const file = quote(at(path));
    const child = await link.exec(["sh", "-c", `[ -f ${file} ] && [ -r ${file} ] || exit 3\necho ok\nbase64 < ${file} | fold -w 76`], { cwd: home });
    child.end();
    let found = (_: boolean) => {};
    const there = new Promise<boolean>((resolve) => (found = resolve));
    const bytes = new ReadableStream<Uint8Array>({
      start(controller) {
        let header = true;
        let rest = "";
        child.onLine("stdout", (line) => {
          if (header) return void ((header = false), found(line === "ok"));
          // Whole groups of four characters decode on their own, however the lines are wrapped.
          const text = rest + line.trim();
          const whole = text.length - (text.length % 4);
          rest = text.slice(whole);
          if (whole) controller.enqueue(Buffer.from(text.slice(0, whole), "base64"));
        });
        child.onExit((code) => {
          found(false);
          if (code === 0) controller.close();
          else controller.error(new Error(`Reading ${path} failed`));
        });
      },
      cancel: () => child.kill(),
    });
    return (await there) ? bytes : null;
  }
  const readBinaryFile = async ({ path }: { path: string }) => {
    const stream = await readFile({ path });
    return stream && new Response(stream).bytes();
  };

  async function writeFile(path: string, bytes: Uint8Array) {
    const file = quote(at(path));
    const result = await sh(`mkdir -p "$(dirname ${file})" && base64 -d > ${file}`, `${Buffer.from(bytes).toString("base64")}\n`);
    if (result.code !== 0) throw failed(`Cannot write ${path}`, result);
  }

  return {
    description: `SSH machine ${link.target}, in ${home}`,
    readFile,
    readBinaryFile,
    readTextFile: async ({ path, encoding, startLine, endLine }) => {
      const bytes = await readBinaryFile({ path });
      if (!bytes) return null;
      const text = new TextDecoder(encoding ?? "utf-8").decode(bytes);
      return startLine === undefined && endLine === undefined ? text : text.split("\n").slice((startLine ?? 1) - 1, endLine).join("\n");
    },
    writeFile: async ({ path, content }) => writeFile(path, await new Response(content).bytes()),
    writeBinaryFile: ({ path, content }) => writeFile(path, content),
    writeTextFile: ({ path, content }) => writeFile(path, encoder.encode(content)),
    async stat({ path }) {
      const file = quote(at(path));
      const { code, stdout } = await sh(
        `if [ -d ${file} ]; then echo directory 0; elif [ -f ${file} ]; then echo file $(wc -c < ${file}); elif [ -e ${file} ]; then echo other 0; else exit 3; fi`,
      );
      const [type, size] = (stdout[0] ?? "").trim().split(/\s+/);
      if (code !== 0 || (type !== "file" && type !== "directory" && type !== "other")) return null;
      return { type, size: Number(size) };
    },
    async listDirectory({ path }) {
      // Each entry as `<kind letter> <name>`, links not followed, names with any characters intact (`nulAsLines`).
      const dir = quote(at(path));
      const result = await sh(
        [
          `[ -e ${dir} ] || exit 3`,
          `cd ${dir} || exit 4`,
          `for f in * .*; do`,
          `  case $f in . | ..) continue ;; esac`,
          `  [ -e "$f" ] || [ -L "$f" ] || continue`,
          `  if [ -L "$f" ]; then k=l; elif [ -d "$f" ]; then k=d; elif [ -f "$f" ]; then k=f; else k=o; fi`,
          `  printf '%s %s\\0' "$k" "$f"`,
          `done | ${nulAsLines}`,
        ].join("\n"),
      );
      if (result.code === 3) return null;
      if (result.code !== 0) throw failed(`${path} is not a folder`, result);
      const kinds = { l: "symlink", d: "directory", f: "file", o: "other" } as const;
      return result.stdout.filter(Boolean).map((line) => {
        const kind = line[0];
        return { name: fromNulLine(line.slice(2)), type: kind === "l" || kind === "d" || kind === "f" ? kinds[kind] : kinds.o };
      });
    },
    async deleteFile({ path }) {
      const file = quote(at(path));
      const result = await sh(`[ -d ${file} ] && [ ! -L ${file} ] && { echo "${path} is a folder" >&2; exit 4; }\n[ -e ${file} ] || [ -L ${file} ] || exit 3\nrm -f ${file}`);
      if (result.code === 3) return false;
      if (result.code !== 0) throw failed(`Cannot delete ${path}`, result);
      return true;
    },
    spawn,
    async run(options) {
      const child = await spawn(options);
      const [stdout, stderr, { exitCode }] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.wait()]);
      return { exitCode, stdout, stderr };
    },
  } satisfies SandboxSession;
}

/** A remote command as a sandbox process: its output as streams of lines (each with its `\n`), its exit, its end. */
function sandboxProcess(child: ChildStream): SandboxProcess {
  let exited = false;
  const exit = new Promise<{ exitCode: number }>((resolve) => child.onExit((code) => ((exited = true), resolve({ exitCode: code ?? 1 }))));
  const output = (stream: "stdout" | "stderr") => {
    let open = true; // until the process exits or the reader cancels
    return new ReadableStream<Uint8Array>({
      start(controller) {
        child.onLine(stream, (line) => open && controller.enqueue(encoder.encode(`${line}\n`)));
        exit.then(() => open && ((open = false), controller.close()));
      },
      cancel: () => void (open = false),
    });
  };
  return { stdout: output("stdout"), stderr: output("stderr"), wait: () => exit, kill: async () => void (exited || child.kill()) };
}
