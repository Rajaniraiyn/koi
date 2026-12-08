import { expect, open, test } from "nsh/test";
import { isAlias, parseSshConfig } from "./config";
import { encode, quote, script, tiedToChannel } from "./remote";
import { gitStatuses } from "./system";

const fake = `${new URL(import.meta.url).pathname.replace(/\/[^/]*$/, "")}/testing/fake-ssh.sh`;

/** Opens the fake-machine app on `scenario` and returns its lines once it finished (`done` or `failed …`, then `cleaned`). */
async function play(scenario: string, timeout = 60_000) {
  const app = await open("./ssh.preview.tsx", { platform: "linux", host: { params: { scenario, fake } } });
  await app.waitFor("text:cleaned", { timeout });
  const lines = app.texts();
  console.log(lines.join("\n"));
  return lines;
}
const line = (lines: string[], prefix: string) => lines.find((each) => each.startsWith(`${prefix} `))?.slice(prefix.length + 1);

test("a command crosses any login shell as base64 inside one sh invocation", () => {
  const command = script("printf '%s' \"$X\"", { path: "/a b:/c", env: { X: "it's" }, cwd: "/tmp/ü" });
  expect(command).toBe(`PATH='/a b:/c'; export PATH\nX='it'\\''s'; export X\ncd '/tmp/ü' || exit 1\nprintf '%s' "$X"`);
  const line = encode(command);
  expect(line).toMatch(/^sh -c 'eval "\$\(printf %s [A-Za-z0-9+/=]+ \| base64 -d\)"'$/);
  const base64 = /printf %s (\S+) \|/.exec(line)?.[1] ?? "";
  expect(new TextDecoder().decode(Buffer.from(base64, "base64"))).toBe(command);
  expect(quote("a'b")).toBe(`'a'\\''b'`);
  expect(() => script("true", { env: { "A B": "x" } })).toThrow();
  expect(tiedToChannel("sleep 1 # a comment")).toContain("(\nsleep 1 # a comment\n) </dev/null &");
});

test("git's porcelain statuses read as koi-find's letters, a rename's old path skipped", () => {
  const statuses = gitStatuses([" M src/a.ts", "?? new.ts", "A  added.ts", " D gone.md", "R  to.ts", "from.ts", "MM both.ts", "UU conflict.ts"]);
  expect([...statuses]).toEqual([
    ["src/a.ts", "M"],
    ["new.ts", "U"],
    ["added.ts", "A"],
    ["gone.md", "D"],
    ["to.ts", "R"],
    ["both.ts", "M"],
    ["conflict.ts", "M"],
  ]);
});

test("an ssh config's Host aliases and Includes are read in order, patterns left out", () => {
  const config = `
# a comment
Host devbox build
    HostName 10.0.0.2
Host *.internal !secret
host=ci
  HOST "quoted name" plain # trailing comment
Include config.d/* ~/other
Match host foo
    Include  "spaced file"
Hostname not-a-host
`;
  expect(parseSshConfig(config)).toEqual([
    { hosts: ["devbox", "build"] },
    { hosts: ["*.internal", "!secret"] },
    { hosts: ["ci"] },
    { hosts: ["quoted name", "plain"] },
    { include: ["config.d/*", "~/other"] },
    { include: ["spaced file"] },
  ]);
  expect(["devbox", "*.internal", "!secret", "a?", "ci"].filter(isAlias)).toEqual(["devbox", "ci"]);
});

test("arguments survive the remote shell: quotes, $, newlines, globs, unicode, spaces", async () => {
  const lines = await play("quoting");
  expect(lines).toContain("exec same");
  expect(lines).toContain("cwd /tmp");
  // Output arrives a line at a time, each with its `\n`, as from the local sandbox.
  expect(lines).toContain("run 0 x y $z|/|\n");
  expect(JSON.parse(line(lines, "capped") ?? "null")).toEqual({
    exitCode: 7, stdout: "é1\n", stderr: "🙂a", stdoutLength: 7, stderrLength: 7,
  });
  expect(JSON.parse(line(lines, "uncapped") ?? "null")).toEqual({ exitCode: 7, stdout: "é1\n222\n", stderr: "🙂ab\nc\n" });
  expect(lines).toContain("done");
});

test("files round-trip over the link: text, binary, stat, listing, missing ones as null, folders made", async () => {
  const lines = await play("files");
  expect(line(lines, "text")).toBe(JSON.stringify("one\ntwo ü\nthree\n"));
  expect(line(lines, "lines")).toBe(JSON.stringify("two ü"));
  expect(lines).toContain("binary 70000 true");
  expect(lines).toContain('empty ""');
  expect(lines).toContain('stat {"type":"file","size":17} {"type":"directory","size":0}');
  expect(line(lines, "list")).toBe(
    JSON.stringify([
      { name: "bin", type: "directory" },
      { name: "empty", type: "file" },
      { name: "notes", type: "directory" },
    ]),
  );
  expect(lines).toContain("missing null null null null");
  expect(lines).toContain("not a folder rejected");
  expect(lines).toContain("delete true false rejected");
  expect(lines).toContain('home true made {"type":"directory","size":0}');
  expect(lines).toContain("done");
});

test("a long-lived line protocol runs over the link, and a command without input ends with its channel", async () => {
  const lines = await play("lines");
  expect(lines).toContain('replies 1,2,3 ü "q"');
  expect(lines).toContain("ended 0 bye");
  expect(lines).toContain("sleeper ended");
  expect(lines).toContain("done");
});

test("a workspace's files are indexed from git there: listed with their changes, found, read again when a turn ends", async () => {
  const lines = await play("git");
  expect(line(lines, "root")).toBe(
    JSON.stringify([
      { name: "fresh", folder: true, status: "U" },
      { name: "src", folder: true, status: "M" },
      { name: ".gitignore", folder: false },
      { name: "gone.md", folder: false, status: "D" },
    ]),
  );
  expect(line(lines, "src")).toBe(
    JSON.stringify([
      { name: "changed.ts", folder: false, status: "M" },
      { name: "kept.ts", folder: false },
      { name: "new.ts", folder: false, status: "U" },
    ]),
  );
  expect(lines).toContain("find src/changed.ts");
  expect(lines).toContain("refreshed");
  expect(line(lines, "plain")).toBe(JSON.stringify([{ name: "x.txt", folder: false }]));
  expect(lines).toContain("status  D gone.md| M src/changed.ts|?? fresh/|?? src/later.ts|?? src/new.ts");
  expect(lines).toContain("done");
});

test("a lost master is reconnecting (what is started waits), comes back on reopen, and a closed link is offline", async () => {
  const lines = await play("reconnect");
  expect(lines).toContain("connection connected");
  expect(lines).toContain("lost reconnecting 1");
  expect(lines).toContain("reopened connected waited");
  expect(lines).toContain("still connected");
  expect(lines).toContain("closed offline OfflineError");
  expect(lines).toContain("done");
});

test("without a terminal to sign in, a password asks for sign-in and an unreachable machine says why", async () => {
  const lines = await play("signin");
  expect(lines).toContain("batch SignInRequired");
  expect(lines).toContain("unreachable Error: ssh: connect to host user@signin port 22: Connection refused");
  expect(lines).toContain("done");
});

test("an SSH machine is reached as a host here, its link shared with the route to the Koi there", async () => {
  const lines = await play("transport");
  expect(lines).toContain("host ssh:user@transport true connected");
  expect(lines).toContain('rendezvous {"port":4123,"secret":"s3","id":"koi-1"}');
  expect(lines).toContain("stream got KOI/1");
  expect(lines).toContain("shared connected");
  expect(lines).toContain("released offline");
  expect(lines).toContain("koi true");
  expect(lines).toContain("no koi false");
  expect(lines).toContain("done");
});

test("signing in happens in ssh's terminal, which a terminal over the link follows", async () => {
  const lines = await play("interactive");
  expect(lines).toContain("signed in connected terminal,over");
  expect(lines).toContain("tty true");
  expect(lines).toContain("done");
});

test("a Koi on an SSH machine is reached through the link: its rendezvous read there, KOI/1 lines into its koi-lan, a turn run there", async () => {
  const lines = await play("koi");
  expect(lines).toContain("mirror true Far connected undefined");
  expect(lines).toContain("turn 1 true");
  expect(lines).toContain("done");
});
