// Test app: an SSH link to a fake machine (testing/fake-ssh.sh), driving the scenario `host.params.scenario` names;
// `done` or `failed …` comes last. The far machine is a scratch folder under /tmp/claude-1000.
import { host, mount, signal, Text, View } from "nsh";
import { homedir } from "os";
import { echoHarnesses } from "../harness/echo";
import { spawnChild } from "../native/child";
import { SignInRequired } from "../sync/machine";
import { finished, type SshCommand, sshLink } from "./link";
import { sshSandbox } from "./sandbox";
import { sshSystem } from "./system";
import { createHost } from "../host";
import { installId, listen } from "../sync/pairing-server";
import { koiTransport } from "../sync/transports";
import { koiRoute, linkTo, probeKoi, readRendezvous, sshTransport } from "./transport";

const lines = signal<string[]>([]);
const say = (line: string) => lines.update((all) => [...all, line]);
const text = (key: string) => {
  const value = host.params[key];
  return typeof value === "string" ? value : "";
};

const scenario = text("scenario");
const root = `/tmp/claude-1000/koi-ssh-${scenario}-${Date.now()}`;
const state = `${root}/far`;
const farHome = `${state}/home`;
const controlDir = `${root}/control`;
const ssh: SshCommand = { program: "sh", args: [text("fake"), state] };
const target = `user@${scenario}`;

/** Runs `script` with sh here, its words after it as `$1`…; fails unless it exits 0. */
async function local(script: string, ...args: string[]) {
  const result = await finished(await spawnChild("sh", ["-c", script, "sh", ...args], homedir()));
  if (result.code !== 0) throw new Error(`${script}: ${result.stderr.join(" ")}`);
  return result.stdout;
}
const until = async (check: () => boolean | Promise<boolean>, what: string) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
};

/** Arguments a shell would mangle: quotes, `$`, backquotes, newlines, globs, unicode, spaces, nothing. */
const tricky = [`it's "quoted"`, "$HOME $(echo no) `echo no`", "two\nlines", "*", "naïve 🐟 ü", "  spaced  ", "", "-n", "a\\b"];

const scenarios: Record<string, () => Promise<void>> = {
  async quoting() {
    const link = await sshLink(target, { ssh, controlDir });
    const echoed = await finished(await link.exec(["sh", "-c", `for a in "$@"; do printf '<%s>' "$a"; done`, "sh", ...tricky]));
    say(`exec ${echoed.stdout.join("\n") === tricky.map((arg) => `<${arg}>`).join("") ? "same" : `differs ${JSON.stringify(echoed.stdout)}`}`);
    const cwd = await finished(await link.exec(["pwd"], { cwd: "/tmp" }));
    say(`cwd ${cwd.stdout[0]}`);
    const sandbox = sshSandbox(link, farHome);
    const run = await sandbox.run({ command: `printf '%s|' "$KOI_X" "$PWD"`, env: { KOI_X: "x y $z" }, workingDirectory: "/" });
    say(`run ${run.exitCode} ${run.stdout}`);
    const command = "printf 'é1\\n222\\n'; printf '🙂ab\\nc\\n' >&2; exit 7";
    say(`capped ${JSON.stringify(await sandbox.run({ command, maxOutputLength: 3 }))}`);
    say(`uncapped ${JSON.stringify(await sandbox.run({ command }))}`);
    link.close();
  },

  async files() {
    const link = await sshLink(target, { ssh, controlDir });
    const sandbox = sshSandbox(link, farHome);
    await sandbox.writeTextFile({ path: "notes/a.txt", content: "one\ntwo ü\nthree\n" });
    say(`text ${JSON.stringify(await sandbox.readTextFile({ path: `${farHome}/notes/a.txt` }))}`);
    say(`lines ${JSON.stringify(await sandbox.readTextFile({ path: "notes/a.txt", startLine: 2, endLine: 2 }))}`);
    const bytes = new Uint8Array(70_000).map((_, i) => (i * 7) % 256);
    await sandbox.writeBinaryFile({ path: "bin/blob", content: bytes });
    const back = await sandbox.readBinaryFile({ path: "bin/blob" });
    say(`binary ${back?.length} ${back?.every((byte, i) => byte === bytes[i])}`);
    await sandbox.writeFile({ path: "empty", content: new Response("").body ?? new ReadableStream() });
    say(`empty ${JSON.stringify(await sandbox.readTextFile({ path: "empty" }))}`);
    say(`stat ${JSON.stringify(await sandbox.stat({ path: "notes/a.txt" }))} ${JSON.stringify(await sandbox.stat({ path: "notes" }))}`);
    const listed = (await sandbox.listDirectory({ path: "." }))?.sort((a, b) => a.name.localeCompare(b.name));
    say(`list ${JSON.stringify(listed)}`);
    say(`missing ${await sandbox.readTextFile({ path: "nope" })} ${await sandbox.readFile({ path: "notes" })} ${await sandbox.stat({ path: "nope" })} ${await sandbox.listDirectory({ path: "nope" })}`);
    say(`not a folder ${await sandbox.listDirectory({ path: "empty" }).then(() => "listed", () => "rejected")}`);
    say(`delete ${await sandbox.deleteFile({ path: "empty" })} ${await sandbox.deleteFile({ path: "empty" })} ${await sandbox.deleteFile({ path: "notes" }).then(() => "deleted", () => "rejected")}`);
    const system = await sshSystem(link);
    await system.makeFolder(`${farHome}/made/deep`);
    say(`home ${system.home === farHome} made ${JSON.stringify(await sandbox.stat({ path: "made/deep" }))}`);
    link.close();
  },

  async lines() {
    const link = await sshLink(target, { ssh, controlDir });
    const sandbox = sshSandbox(link, farHome);
    // A line protocol server, as Codex's app-server is: a JSON line in, one out, until its input ends.
    const server = await sandbox.spawn({ command: `while IFS= read -r line; do printf '{"echo":%s}\\n' "$line"; done; echo bye >&2`, stdin: true });
    const writer = server.stdin.getWriter();
    const encoder = new TextEncoder();
    const replies: string[] = [];
    void (async () => {
      const reader = server.stdout.pipeThrough(new TextDecoderStream()).getReader();
      for (let read = await reader.read(); !read.done; read = await reader.read()) replies.push(...read.value.split("\n").filter(Boolean));
    })();
    for (const id of [1, 2, 3]) await writer.write(encoder.encode(`${JSON.stringify({ id, text: "ü \"q\"" })}\n`));
    await until(() => replies.length === 3, "three replies");
    say(`replies ${replies.map((reply) => JSON.parse(reply).echo.id).join(",")} ${JSON.parse(replies[0]).echo.text}`);
    await writer.close();
    const [{ exitCode }, stderr] = await Promise.all([server.wait(), new Response(server.stderr).text()]);
    say(`ended ${exitCode} ${stderr.trim()}`);

    // A command that reads nothing ends with its channel: killed here, it is gone there too.
    const sleeper = await sandbox.spawn({ command: `sh -c 'echo $$ > ${farHome}/sleeper; exec sleep 30'` });
    await until(async () => (await local(`cat "$1" 2>/dev/null || true`, `${farHome}/sleeper`)).length > 0, "the sleeper");
    const pid = (await local(`cat "$1"`, `${farHome}/sleeper`))[0];
    await sleeper.kill();
    await until(async () => (await local(`kill -0 "$1" 2>/dev/null && echo alive || true`, pid)).length === 0, "the sleeper to end");
    say("sleeper ended");
    link.close();
  },

  async git() {
    await local(
      [
        'cd "$1" && git init -q repo && cd repo && git config user.email t@t && git config user.name t',
        "printf 'node_modules\\n' > .gitignore && mkdir -p src node_modules && echo a > src/kept.ts && echo b > src/changed.ts && echo c > gone.md",
        "git add -A && git commit -qm one && echo b2 > src/changed.ts && rm gone.md && echo n > src/new.ts && echo i > node_modules/ignored.js",
        "mkdir fresh && echo f > fresh/f.ts && mkdir ../plain && echo p > ../plain/x.txt",
      ].join("\n"),
      farHome,
    );
    const link = await sshLink(target, { ssh, controlDir });
    const system = await sshSystem(link);
    const repo = `${farHome}/repo`;
    say(`root ${JSON.stringify(await system.listFiles(repo, ""))}`);
    say(`src ${JSON.stringify(await system.listFiles(repo, "src"))}`);
    say(`find ${(await system.findFiles(repo, "changed"))[0]?.path}`);
    await local('echo later > "$1/src/later.ts"', repo);
    system.filesChanged(repo);
    await until(async () => (await system.findFiles(repo, "later")).length > 0, "the new file");
    say("refreshed");
    say(`plain ${JSON.stringify(await system.listFiles(`${farHome}/plain`, ""))}`);
    const changes = await system.sandbox.run({ command: "git status --porcelain", workingDirectory: repo });
    say(`status ${changes.stdout.split("\n").filter(Boolean).sort().join("|")}`);
    link.close();
  },

  async reconnect() {
    const link = await sshLink(target, { ssh, controlDir });
    let closes = 0;
    link.onClose(() => closes++);
    say(`connection ${link.connection()}`);
    // The master dies, as when the network goes.
    await local('kill $(cat "$1"/*)', controlDir);
    await until(() => link.connection() === "reconnecting", "reconnecting");
    say(`lost ${link.connection()} ${closes}`);
    const waiting = link.exec(["echo", "waited"]);
    await link.reopen();
    say(`reopened ${link.connection()} ${(await finished(await waiting)).stdout[0]}`);
    link.setRetrying(false);
    say(`still ${link.connection()}`);
    link.close();
    say(`closed ${link.connection()} ${await link.exec(["true"]).then(() => "ran", (error) => error.name)}`);
  },

  async signin() {
    await local('printf hunter2 > "$1/password"', state);
    const refused = await sshLink(target, { ssh, controlDir }).then(() => "opened", (error) => (error instanceof SignInRequired ? "SignInRequired" : `${error}`));
    say(`batch ${refused}`);
    await local('rm "$1/password" && touch "$1/unreachable"', state);
    say(`unreachable ${await sshLink(target, { ssh, controlDir }).then(() => "opened", (error) => `${error.name}: ${error.message}`)}`);
  },

  async interactive() {
    await local('printf hunter2 > "$1/password"', state);
    const shown: string[] = [];
    const link = await sshLink(target, {
      ssh,
      controlDir,
      signIn(terminal) {
        shown.push(terminal ? "terminal" : "over");
        terminal?.onData((data) => data.includes("password:") && terminal.write("hunter2\r"));
      },
    });
    say(`signed in ${link.connection()} ${shown.join(",")}`);
    const tty = await link.tty(["sh", "-c", 'echo "tty $(( 6 * 7 ))"'], farHome, 80, 24);
    let output = "";
    tty.onData((data) => (output += data));
    await new Promise((resolve) => tty.onExit(resolve));
    say(`tty ${output.includes("tty 42")}`);
    link.close();
  },

  async koi() {
    // A Koi on the far machine: a host served by koi-lan here, reached only as the Koi-over-SSH route reaches one: its
    // rendezvous read over the link, then `KOI/1` lines over `ssh -W` into koi-lan's line mode.
    const desk = createHost("far", "Far", echoHarnesses);
    const served = listen(desk, 0);
    await until(() => Boolean(served.pairing()), "koi-lan to listen");
    const port = Number(served.pairing()?.address.split(":").pop());
    const id = await installId();
    await local('mkdir -p "$1/.local/state/koi" && printf \'{"port":%s,"secret":"%s","id":"%s"}\' "$2" "$3" "$4" > "$1/.local/state/koi/lan.json"', farHome, String(port), served.secret, id);
    // What `-W 127.0.0.1:<port>` reaches: that port, through bash's /dev/tcp.
    await local(`printf '%s' 'exec bash -c "exec 3<>/dev/tcp/127.0.0.1/${port}; cat <&3 & cat >&3"' > "$1/forward"`, state);
    const nowhere = () => Promise.reject(new Error("only SSH here"));
    const transport = koiTransport({ lan: nowhere, here: nowhere, ssh: (to, options) => koiRoute(to, { ...options, ssh, controlDir }) });
    const reached = await transport.reach({ id: `koi-ssh:${target}`, kind: "koi", name: target, routes: [{ via: "ssh", target }] });
    say(`mirror ${reached.host.id === id} ${reached.host.name} ${reached.host.connection?.()} ${reached.token}`);
    const session = await reached.host.createSession(farHome);
    await reached.host.send(session, "over ssh");
    const chat = reached.host.chat(session);
    const replied = () => chat.messages.some((message) => message.role === "assistant" && JSON.stringify(message.parts).includes("over ssh"));
    await until(replied, "the echo over the far Koi");
    say(`turn ${desk.sessions().length} ${replied()}`);
    reached.close();
  },

  async transport() {
    await local('mkdir -p "$1/.local/state/koi" && printf \'{"port":4123,"secret":"s3","id":"koi-1"}\' > "$1/.local/state/koi/lan.json"', farHome);
    const transport = sshTransport({ ssh, harnesses: echoHarnesses, controlDir });
    const reached = await transport.reach({ id: `ssh:${target}`, kind: "ssh", name: "Box", target });
    say(`host ${reached.host.id} ${reached.host.home === farHome} ${reached.host.connection?.()}`);
    const route = await linkTo(target, { ssh, controlDir });
    say(`rendezvous ${JSON.stringify(await readRendezvous(route))}`);
    // The forwarded stream: what `-W` reaches is a line echo here.
    await local('printf "while IFS= read -r l; do echo \\"got \\$l\\"; done" > "$1/forward"', state);
    const stream = await route.stream("127.0.0.1", 4123);
    const got = new Promise<string>((resolve) => stream.onLine("stdout", resolve));
    stream.write("KOI/1\n");
    say(`stream ${await got}`);
    stream.kill();
    reached.close();
    say(`shared ${route.connection()}`);
    route.close();
    await until(() => route.connection() === "offline", "the last user to let it go");
    say(`released ${route.connection()}`);
    say(`koi ${await probeKoi(target, { ssh, controlDir })}`);
    await local('rm "$1/.local/state/koi/lan.json"', farHome);
    say(`no koi ${await probeKoi(target, { ssh, controlDir })}`);
  },
};

(async () => {
  try {
    await local('mkdir -p "$1"', farHome);
    const run = scenarios[scenario];
    if (!run) throw new Error(`no scenario ${scenario}`);
    await run();
    say("done");
  } catch (error) {
    say(`failed ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
  } finally {
    await local('rm -rf "$1"', root).catch(() => {});
    say("cleaned");
  }
})();

mount(() => <View>{lines().map((line) => <Text>{line}</Text>)}</View>);
