// What Claude Code's CLI says of itself: its models, its slash commands, whether it is installed and signed in.
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { query } from "@anthropic-ai/claude-agent-sdk/browser";
import { z } from "zod";
import { parseJson } from "../lib/json";
import { route } from "./claude-options";
import type { Health, SlashCommand } from "./define";
import type { SandboxSession } from "./sandbox";
import { withSandboxSocket } from "./socket";

/** Claude Code's models, from a short-lived CLI that is asked and closed (no prompt, nothing billed). */
export async function models(sandbox: SandboxSession, settings: Options) {
  const command = [settings.pathToClaudeCodeExecutable ?? "claude", ...route({}).args];
  const asking = withSandboxSocket({ sandbox, argv: command }, (websocket) => query({ prompt: (async function* () {})(), websocket }));
  try {
    return (await asking.supportedModels()).map((model) => ({ id: model.value, label: model.displayName, description: model.description }));
  } finally {
    asking.close();
  }
}

/**
 * Claude Code's slash commands in `workDir` (its own, the user's, the project's, plugins' and MCP servers' prompts) and
 * its subagents, from what a short-lived CLI answers to the Agent SDK's initialize: nothing sent, nothing billed.
 */
export async function commands(sandbox: SandboxSession, workDir: string, settings: Options): Promise<SlashCommand[]> {
  const command = [settings.pathToClaudeCodeExecutable ?? "claude", ...route({}).args];
  const asking = withSandboxSocket({ sandbox, argv: command, cwd: workDir }, (websocket) => query({ prompt: (async function* () {})(), websocket }));
  try {
    const { commands, agents } = await asking.initializationResult();
    return [
      ...commands.map(({ name, description, argumentHint, builtin }): SlashCommand => ({ name, description: description || undefined, argumentHint: argumentHint || undefined, kind: builtin ? "builtin" : "command" })),
      ...agents.map(({ name, description }): SlashCommand => ({ name, description: description || undefined, kind: "agent" })),
    ];
  } finally {
    asking.close();
  }
}

/** What `claude auth status` prints, of what Koi reads. */
const authStatus = z.object({ loggedIn: z.boolean().optional() });

/** `claude --version` and `claude auth status`, at once: no session, nothing billed. */
export async function health(sandbox: SandboxSession, settings: Options): Promise<Health> {
  const claude = settings.pathToClaudeCodeExecutable ?? "claude";
  const run = (command: string) => Promise.resolve(sandbox.run({ command })).catch(() => undefined);
  const [version, status] = await Promise.all([run(`${claude} --version`), run(`${claude} auth status`)]);
  if (!version || version.exitCode !== 0) return { installed: false, message: "Install Claude Code: npm install -g @anthropic-ai/claude-code" };
  const installed = { installed: true, version: version.stdout.trim().split(" ")[0] };
  const auth = authStatus.safeParse(parseJson(status?.stdout ?? ""));
  if (!auth.success) return { ...installed, message: "Ready" };
  const signedIn = auth.data.loggedIn === true;
  return { ...installed, signedIn, message: signedIn ? "Ready" : "Sign in: run `claude` in a terminal and /login" };
}
