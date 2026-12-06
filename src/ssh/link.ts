// One SSH connection to a machine, shared by everything that runs there: a master connection (ssh's ControlMaster,
// its socket in the app's data folder) that the commands, terminals and forwarded streams multiplex over. Only `ssh`
// runs here (src/native/child.ts, src/native/pty.ts): the user's ~/.ssh/config and agent sign in; Koi never sees a
// password. A sign-in ssh asks for happens in a terminal the user answers (`ReachOptions.signIn`); retries ask nothing
// (BatchMode) and fail with `SignInRequired`.
//
// Everything a link starts (the master, each command, terminal and stream) is its own, not a view's (they start after
// a microtask, outside the reactive owner that asked), and ends with it. Commands are tied to the link's life on the
// far side too: one in a terminal gets a hangup when its channel closes, one that reads its input ends on its end, and
// one that reads none is tied to its channel (`tiedToChannel`, src/ssh/sandbox.ts).

import { createHash } from "crypto";
import { unlink } from "fs/promises";
import { type Accessor, untracked } from "nsh";
import { homedir } from "os";
import process from "process";
import type { Connection } from "../host";
import { type ChildStream, spawnChild } from "../native/child";
import { type Pty, spawnPty } from "../native/pty";
import { connectionState, OfflineError } from "../sync/connection";
import { type ReachOptions, SignInRequired } from "../sync/machine";
import { encode, loginPathScript, quote, script } from "./remote";

export type SshLink = {
  /** The destination it connects to (`~/.ssh/config`'s `Host`, or `user@host[:port]`). */
  target: string;
  /** Up, being reopened (what is started waits), or given up on (what is started fails at once). */
  connection: Accessor<Connection>;
  /** Runs `argv` there in `cwd` (a POSIX shell quotes it, whatever the user's login shell; their login PATH applies). */
  exec(argv: string[], options?: { cwd?: string }): Promise<ChildStream>;
  /** Runs `argv` there in a pseudo-terminal of `cols` × `rows` in `cwd` (resizes reach it); no `argv`: the user's login shell. */
  tty(argv: string[] | undefined, cwd: string, cols: number, rows: number): Promise<Pty>;
  /** A byte stream to `host`:`port` as the far machine reaches it (`ssh -W`), as lines of text. */
  stream(host: string, port: number): Promise<ChildStream>;
  /** Opens the master connection again (after it was lost), signing in through `options.signIn` if it must. */
  reopen(options?: Pick<ReachOptions, "signIn">): Promise<void>;
  /** Calls `listener` whenever the master connection is lost. */
  onClose(listener: () => void): () => void;
  /** Whoever reopens it says whether it still does (what is started waits) or gave up (it fails at once). */
  setRetrying(retrying: boolean): void;
  /** Closes it for good: what runs there ends. */
  close(): void;
};

/** How a link runs ssh: the program and the arguments before ssh's own (tests give a fake ssh). */
export type SshCommand = { program: string; args: string[] };

/** `sshLink`'s options: how to sign in, how ssh runs, and the folder its socket is in (tests: the app has no data folder). */
export type LinkOptions = ReachOptions & { ssh?: SshCommand; controlDir?: string };

/** What ssh says when only the user can let it in: a password, a passphrase, a host key to accept or a changed one. */
const asksUser = /permission denied|host key verification failed|passphrase|password|authenticity of host|identification has changed/i;

/** How long a login shell may take to print its PATH before commands run with sshd's default one. */
const pathProbeTimeout = 15_000;

/** The master connection's options: its socket, no persistence past its process, a keepalive that notices a dead link in 45 s. */
const masterOptions = (socket: string) =>
  ["-M", "-N", "-o", `ControlPath=${socket}`, "-o", "ControlPersist=no", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3", "-o", "ConnectTimeout=15"];

/** Opens a link to `target`, signing in through `options.signIn` if it must (else failing with `SignInRequired`). */
export async function sshLink(target: string, options: LinkOptions = {}): Promise<SshLink> {
  const ssh = options.ssh ?? { program: "ssh", args: [] };
  const home = homedir();
  const socket = await controlPath(target, options.controlDir);
  const state = connectionState(() => target);
  const closeListeners = new Set<() => void>();
  /** What it started that still runs: all of it ends with the link. */
  const running = new Set<{ kill(): void }>();
  let master: { kill(): void } | undefined;
  let opening: Promise<void> | undefined;
  let loginPath: Promise<string | undefined> | undefined;
  let closed = false;

  const own = <P extends { kill(): void; onExit(listener: (code: number | null) => void): () => void }>(started: P) => {
    running.add(started);
    started.onExit(() => running.delete(started));
    return started;
  };
  const spawn = async (args: string[]) => own(await spawnChild(ssh.program, [...ssh.args, ...args], home));
  const spawnTerminal = async (args: string[], cols: number, rows: number) => {
    await Promise.resolve();
    return own(await spawnPty(ssh.program, [...ssh.args, ...args], home, cols, rows));
  };
  /** Over the master, asking nothing: a command's channel. */
  const channel = (command: string) => spawn(["-S", socket, "-o", "BatchMode=yes", "-T", target, "--", encode(command)]);
  const isUp = async () => (await finished(await spawn(["-S", socket, "-O", "check", target]))).code === 0;

  /** Starts the master and resolves once it is up; in a terminal it shows (`signIn`) if ssh asks anything first. */
  async function startMaster(signIn?: ReachOptions["signIn"]) {
    // A master left by an earlier run (its socket still there, alive or not) would keep this one from listening.
    if (await isUp()) await finished(await spawn(["-S", socket, "-O", "exit", target]));
    await unlink(socket).catch(() => {});

    let said = "";
    let asked = false;
    let up = false;
    const started = signIn
      ? await spawnTerminal([...masterOptions(socket), target], 80, 24)
      : await spawn([...masterOptions(socket), "-o", "BatchMode=yes", target]);
    if ("onData" in started)
      started.onData((data) => {
        said += data;
        if (asked || up || !signIn) return;
        asked = true;
        signIn(started);
      });
    else for (const stream of ["stdout", "stderr"] as const) started.onLine(stream, (line) => (said += `${line}\n`));
    let exited = false;
    started.onExit(() => (exited = true));
    master = started;
    try {
      while (!(up = await isUp())) {
        if (closed) throw new OfflineError(target);
        if (exited) throw failure(target, said);
        await sleep(300);
      }
    } catch (error) {
      started.kill();
      throw error;
    } finally {
      if (asked) signIn?.(undefined);
    }
    started.onExit(() => {
      if (master !== started) return;
      master = undefined;
      if (closed) return;
      state.settle("reconnecting");
      for (const listener of closeListeners) listener();
    });
  }

  /** The user's login PATH there, asked once (again after a try the link's loss cut short). */
  function path() {
    loginPath ??= (async () => {
      const probe = await channel(loginPathScript);
      const timer = setTimeout(() => probe.kill(), pathProbeTimeout);
      const { code, stdout } = await finished(probe);
      clearTimeout(timer);
      if (code === 255) loginPath = undefined;
      return stdout[0] || undefined;
    })();
    return loginPath;
  }

  const link: SshLink = {
    target,
    connection: state.connection,
    async exec(argv, { cwd } = {}) {
      await state.ready();
      return channel(script(argv.map(quote).join(" "), { path: await path(), cwd }));
    },
    async tty(argv, cwd, cols, rows) {
      await state.ready();
      // No command: the user's login shell, with its own PATH.
      const command = argv ? script(argv.map(quote).join(" "), { path: await path(), cwd }) : script(`exec "\${SHELL:-sh}" -l`, { cwd });
      return spawnTerminal(["-S", socket, "-tt", target, "--", encode(command)], cols, rows);
    },
    async stream(host, port) {
      await state.ready();
      return spawn(["-S", socket, "-o", "BatchMode=yes", "-W", `${host}:${port}`, target]);
    },
    reopen({ signIn } = {}) {
      if (closed) return Promise.reject(new OfflineError(target));
      if (master && !opening) return Promise.resolve();
      opening ??= startMaster(signIn)
        .then(() => state.settle("connected"))
        .finally(() => (opening = undefined));
      return opening;
    },
    onClose(listener) {
      closeListeners.add(listener);
      return () => closeListeners.delete(listener);
    },
    setRetrying(retrying) {
      if (!closed && untracked(state.connection) !== "connected") state.settle(retrying ? "reconnecting" : "offline");
    },
    close() {
      if (closed) return;
      closed = true;
      master = undefined;
      for (const each of running) each.kill();
      running.clear();
      closeListeners.clear();
      state.settle("offline");
    },
  };

  try {
    await link.reopen(options);
  } catch (error) {
    link.close();
    throw error;
  }
  return link;
}

/** Why a master that ended before it was up did: the user must sign in, or what ssh said last. */
function failure(target: string, said: string): Error {
  if (asksUser.test(said)) return new SignInRequired(target);
  const lines = said.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").split(/\r?\n|\r/).map((line) => line.trim()).filter(Boolean);
  return new Error(lines.at(-1) ?? `ssh to ${target} ended`);
}

/** Where the link's socket is: the app's data folder, or ~/.cache/koi where that path is too long for a socket. */
async function controlPath(target: string, controlDir?: string) {
  // A name per destination, as long as ssh's own `%C` (40 hex digits), known here so a stale socket can be removed.
  const name = createHash("sha1").update(target).digest("hex");
  // Sockets' paths hold 104 bytes (macOS); ssh binds a temporary name 17 bytes longer first.
  const fits = (folder: string) => new TextEncoder().encode(`${folder}/${name}`).length + 17 < 104;
  const folders = controlDir ? [controlDir] : [...(process.dataDir ? [`${process.dataDir}/ssh`] : []), `${homedir()}/.cache/koi`];
  const folder = folders.find(fits) ?? folders[folders.length - 1];
  // Only the user may reach the sockets: anyone who can open one runs commands as them there.
  const made = await finished(await spawnChild("sh", ["-c", 'umask 077 && mkdir -p "$1" && chmod 700 "$1"', "sh", folder], homedir()));
  if (made.code !== 0) throw new Error(`Cannot make ${folder}: ${made.stderr.join(" ")}`);
  return `${folder}/${name}`;
}

/** Waits for `child` to end: its exit status and its output's lines. */
export function finished(child: ChildStream): Promise<{ code: number | null; stdout: string[]; stderr: string[] }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  child.onLine("stdout", (line) => stdout.push(line));
  child.onLine("stderr", (line) => stderr.push(line));
  return new Promise((resolve) => child.onExit((code) => resolve({ code, stdout, stderr })));
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
