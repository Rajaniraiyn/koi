// A machine in memory for tests: a `System` whose sandbox keeps files in a map and answers commands from a script, and
// whose shell echoes. `fakeSystem` also returns what the host asked of it, to assert on.
import type {
  Experimental_SandboxProcess as SandboxProcess,
  Experimental_SandboxSession as SandboxSession,
  Experimental_SandboxSpawnOptions as SpawnOptions,
  Experimental_SandboxSpawnOptionsWithStdin as SpawnWithStdin,
  Experimental_SandboxSpawnOptionsWithoutStdin as SpawnWithoutStdin,
  Experimental_WritableSandboxProcess as WritableProcess,
} from "@ai-sdk/provider-utils";
import { splitCommand } from "../harness/sandbox";
import { fileIndex, type IndexedFile } from "../native/find";
import type { Pty } from "../native/pty";
import type { System } from "./system";

const encoder = new TextEncoder();

export type Answer = { exitCode?: number; stdout?: string; stderr?: string };

/** What `argv` answers when run in `cwd`. A throw is the sandbox failing to start it (ENOENT for a missing program); none answers 127. */
export type Script = (argv: string[], cwd: string | undefined) => Answer | undefined;

const bytesOf = (content: string | Uint8Array) => (typeof content === "string" ? encoder.encode(content) : content);

export function memorySandbox(files: Map<string, Uint8Array>, folders: Set<string>, script: Script, ran: { argv: string[]; cwd?: string }[]) {
  const children = (path: string) => {
    const prefix = path.endsWith("/") ? path : `${path}/`;
    const names = new Map<string, "file" | "directory">();
    for (const file of files.keys()) if (file.startsWith(prefix)) names.set(file.slice(prefix.length).split("/")[0], file.includes("/", prefix.length) ? "directory" : "file");
    for (const folder of folders) if (folder.startsWith(prefix) && folder !== prefix) names.set(folder.slice(prefix.length).split("/")[0], "directory");
    return names;
  };
  const isFolder = (path: string) => folders.has(path) || children(path).size > 0;

  async function spawn(options: SpawnWithStdin): Promise<WritableProcess>;
  async function spawn(options: SpawnWithoutStdin): Promise<SandboxProcess>;
  async function spawn(options: SpawnOptions): Promise<SandboxProcess | WritableProcess>;
  async function spawn({ command, workingDirectory, stdin }: SpawnOptions): Promise<SandboxProcess | WritableProcess> {
    if (stdin) throw new Error("The fake sandbox takes no input");
    const argv = splitCommand(command);
    ran.push({ argv, cwd: workingDirectory });
    const { exitCode = 0, stdout = "", stderr = "" } = script(argv, workingDirectory) ?? { exitCode: 127, stderr: `sh: ${argv[0]}: command not found\n` };
    const stream = (text: string) => new ReadableStream<Uint8Array>({ start: (controller) => (controller.enqueue(encoder.encode(text)), controller.close()) });
    return { stdout: stream(stdout), stderr: stream(stderr), wait: async () => ({ exitCode }), kill: async () => {} };
  }

  return {
    description: "a machine in memory",
    readFile: async ({ path }) => (files.has(path) ? new Response(files.get(path)).body : null),
    readBinaryFile: async ({ path }) => files.get(path) ?? null,
    readTextFile: async ({ path }) => {
      const bytes = files.get(path);
      return bytes ? new TextDecoder().decode(bytes) : null;
    },
    writeFile: async ({ path, content }) => void files.set(path, await new Response(content).bytes()),
    writeBinaryFile: async ({ path, content }) => void files.set(path, content),
    writeTextFile: async ({ path, content }) => void files.set(path, encoder.encode(content)),
    stat: async ({ path }) => {
      const bytes = files.get(path);
      if (bytes) return { type: "file", size: bytes.length };
      return isFolder(path) ? { type: "directory", size: 0 } : null;
    },
    listDirectory: async ({ path }) => (isFolder(path) ? [...children(path)].map(([name, type]) => ({ name, type })) : null),
    deleteFile: async ({ path }) => files.delete(path),
    spawn,
    async run(options) {
      const child = await spawn(options);
      const [stdout, stderr, { exitCode }] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.wait()]);
      return { exitCode, stdout, stderr };
    },
  } satisfies SandboxSession;
}

function echoShell(): Pty & { typed: string[] } {
  const typed: string[] = [];
  const data = new Set<(data: string) => void>();
  const exits = new Set<(code: number | null) => void>();
  return {
    typed,
    write: (text) => (typed.push(text), data.forEach((listener) => listener(text))),
    resize() {},
    kill: () => exits.forEach((listener) => listener(0)),
    onData: (listener) => (data.add(listener), () => data.delete(listener)),
    onExit: (listener) => (exits.add(listener), () => exits.delete(listener)),
  };
}

/** `system` is what a host is given; `files`, `ran`, `changed`, `closed`, `made` and `shells` are what the test arranges and reads back. */
export function fakeSystem({ home = "/home/test", files = {}, script = () => undefined }: { home?: string; files?: Record<string, string | Uint8Array>; script?: Script } = {}) {
  const contents = new Map(Object.entries(files).map(([path, content]) => [path, bytesOf(content)]));
  const folders = new Set<string>([home]);
  const ran: { argv: string[]; cwd?: string }[] = [];
  const changed: string[] = [];
  const closed: string[] = [];
  const made: string[] = [];
  const shells: (Pty & { typed: string[] })[] = [];
  const sandbox = memorySandbox(contents, folders, script, ran);
  const indexed = (workspace: string) => {
    const prefix = `${workspace}/`;
    return fileIndex([...contents.keys()].filter((path) => path.startsWith(prefix)).map((path): IndexedFile => ({ path: path.slice(prefix.length) })));
  };
  const system: System = {
    home,
    sandbox,
    spawnShell: async () => {
      const shell = echoShell();
      shells.push(shell);
      return shell;
    },
    findFiles: (workspace, query, limit) => indexed(workspace).find(query, limit),
    listFiles: (workspace, dir) => indexed(workspace).list(dir),
    filesChanged: (workspace) => void changed.push(workspace),
    closeFiles: (workspace) => void closed.push(workspace),
    makeFolder: async (path) => void (made.push(path), folders.add(path)),
  };
  return { system, files: contents, ran, changed, closed, made, shells };
}
