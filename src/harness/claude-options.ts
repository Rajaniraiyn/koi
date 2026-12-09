// Where each Agent SDK option goes on a sandboxed `claude` CLI's command line.
import type { HarnessV1CallWarning } from "@ai-sdk/harness";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { unsupportedSetting } from "./define";
import type { SandboxSession } from "./sandbox";
import { apiBaseURLSchema, type HarnessOption, type HarnessOptions } from "./settings";

type NativeSettings = Exclude<Options["settings"], string | undefined>;

export const claudeFeatureOptions = [
  { id: "appConnectors", label: "App connectors", detail: "Allow Claude Code to discover supported claude.ai connectors." },
  { id: "artifacts", label: "Artifacts", detail: "Allow Claude Code to publish artifacts when the account supports them." },
].map((option): HarnessOption => ({ ...option, kind: "switch", default: false, refreshCatalog: true }));

/** Claude Code's own range for `autoCompactWindow`: "at least 100000" (the SDK's settings type); T3 Code offers up to 1M. */
const autoCompactRange = { min: 100_000, max: 1_000_000 } as const;
/** Claude Code's setting of the tokens at which it compacts by itself; unset, its own default for the model stands. */
export const autoCompactWindowOption = {
  id: "autoCompactWindow", label: "Auto-compact window", kind: "number", ...autoCompactRange,
  detail: "Tokens at which Claude Code compacts the conversation by itself, from 100,000 to 1,000,000. Leave blank for its default. A change restarts Claude Code before the next turn, which resumes the session from its saved transcript (a cold resume).",
} as const satisfies HarnessOption;

export function claudeLaunchOptions(options?: HarnessOptions) {
  return {
    baseURL: apiBaseURLSchema.optional().parse(options?.apiBaseURL),
    autoCompactWindow: z.number().int().min(autoCompactRange.min).max(autoCompactRange.max).optional().parse(options?.autoCompactWindow),
    appConnectors: options?.appConnectors === true,
    artifacts: options?.artifacts === true,
  };
}

/** A settings file's JSON: an object, whose keys the CLI reads and checks itself. */
const settingsFile = z.custom<NativeSettings>((value) => typeof value === "object" && value !== null && !Array.isArray(value), "The Claude Code settings file is not a JSON object.");

export async function launchSettings(sandbox: SandboxSession, settings: Options["settings"], cwd: string | undefined, launch: ReturnType<typeof claudeLaunchOptions>): Promise<NativeSettings> {
  const source = typeof settings === "string" && !settings.trimStart().startsWith("{")
    ? await sandbox.readTextFile({ path: cwd && !/^([a-z]:)?[\\/]/i.test(settings) ? `${cwd}/${settings}` : settings }) : settings;
  if (source === null) throw new Error("Could not read the Claude Code settings file.");
  const config = typeof source === "string" ? settingsFile.parse(JSON.parse(source)) : source;
  return {
    ...config,
    // TODO(t3-parity): T3 Code also sets CLAUDE_CODE_AUTO_COMPACT_WINDOW in the environment; the setting alone is what this CLI's settings type documents.
    ...(launch.autoCompactWindow && { autoCompactWindow: launch.autoCompactWindow }),
    ...(!launch.appConnectors && { disableClaudeAiConnectors: true }),
    // Keep the legacy key for Claude Code versions that only read disableArtifact.
    ...(!launch.artifacts && { enableArtifact: false, disableArtifact: true }),
    ...(launch.baseURL ? { env: { ...config?.env, ANTHROPIC_BASE_URL: launch.baseURL } } : {}),
  };
}

/** What an Agent SDK option becomes: CLI flags, none (`passed`), or `unsupported` (a Node SDK setting a sandboxed CLI cannot take). */
type Route<K extends keyof Options> = (value: NonNullable<Options[K]>) => string[] | "unsupported";
/** A CLI flag: `true` alone, arrays joined by commas, objects as JSON. */
const flag = (name: `--${string}`) => (value: unknown) =>
  value === true ? [name] : value === false ? [] : [name, Array.isArray(value) ? value.join(",") : typeof value === "object" ? JSON.stringify(value) : String(value)];
const passed = () => [];
const unsupported = () => "unsupported" as const;

/** Where each Agent SDK option goes. Exhaustive: an option a new SDK adds fails `bun check` until it is placed. */
const routes: { [K in keyof Options]: Route<K> } = {
  model: flag("--model"),
  fallbackModel: flag("--fallback-model"),
  effort: flag("--effort"),
  agent: flag("--agent"),
  agents: flag("--agents"),
  betas: flag("--betas"),
  maxTurns: flag("--max-turns"),
  maxBudgetUsd: flag("--max-budget-usd"),
  maxThinkingTokens: flag("--max-thinking-tokens"),
  taskBudget: ({ total }) => ["--task-budget", String(total)],
  thinking: (thinking) => [
    ...(thinking.type === "enabled" && thinking.budgetTokens !== undefined
      ? ["--max-thinking-tokens", String(thinking.budgetTokens)]
      : [`--thinking=${thinking.type === "disabled" ? "disabled" : "adaptive"}`]),
    ...(thinking.type !== "disabled" && "display" in thinking && thinking.display ? ["--thinking-display", thinking.display] : []),
  ],
  systemPrompt: (prompt) =>
    typeof prompt === "string" || Array.isArray(prompt) ? ["--system-prompt", [prompt].flat().join("\n")]
    : prompt.type === "custom" ? ["--system-prompt", [prompt.prompt].flat().join("\n")]
    : [...(prompt.append ? ["--append-system-prompt", prompt.append] : []), ...(prompt.excludeDynamicSections ? ["--exclude-dynamic-system-prompt-sections"] : [])],
  tools: (tools) => ["--tools", Array.isArray(tools) ? tools.join(",") : "default"],
  allowedTools: flag("--allowedTools"),
  disallowedTools: flag("--disallowedTools"),
  mcpServers: (servers) => {
    const external = Object.fromEntries(Object.entries(servers).filter(([, server]) => server.type !== "sdk"));
    return Object.keys(external).length ? ["--mcp-config", JSON.stringify({ mcpServers: external })] : [];
  },
  strictMcpConfig: flag("--strict-mcp-config"),
  plugins: (plugins) => plugins.flatMap((plugin) => ("path" in plugin ? ["--plugin-dir", plugin.path] : [])),
  settings: flag("--settings"),
  sandbox: (sandbox) => ["--settings", JSON.stringify({ sandbox })],
  managedSettings: flag("--managed-settings"),
  settingSources: flag("--setting-sources"),
  additionalDirectories: (dirs) => dirs.flatMap((dir) => ["--add-dir", dir]),
  projectConfigRoot: flag("--project-config-root"),
  permissionMode: flag("--permission-mode"),
  allowDangerouslySkipPermissions: flag("--allow-dangerously-skip-permissions"),
  permissionPromptToolName: flag("--permission-prompt-tool"),
  permissionPrompts: flag("--permission-prompts"),
  resume: flag("--resume"),
  continue: flag("--continue"),
  forkSession: flag("--fork-session"),
  sessionId: flag("--session-id"),
  resumeSessionAt: flag("--resume-session-at"),
  resumeDropsTurn: flag("--resume-drops-turn"),
  persistSession: (persist) => (persist ? [] : ["--no-session-persistence"]),
  includeHookEvents: flag("--include-hook-events"),
  forwardSubagentText: flag("--forward-subagent-text"),
  title: flag("--name"),
  debug: flag("--debug"),
  debugFile: flag("--debug-file"),
  extraArgs: (extra) => Object.entries(extra).flatMap(([flag, value]) => (value === null ? [`--${flag}`] : [`--${flag}`, value])),
  abortController: passed,
  canUseTool: passed,
  hooks: passed,
  onElicitation: passed,
  onUserDialog: passed,
  supportedDialogKinds: passed,
  promptSuggestions: passed,
  cwd: passed,
  stderr: passed,
  outputFormat: passed,
  pathToClaudeCodeExecutable: passed,
  includePartialMessages: passed,
  env: unsupported,
  executable: unsupported,
  executableArgs: unsupported,
  spawnClaudeCodeProcess: unsupported,
  sessionStore: unsupported,
  sessionStoreFlush: unsupported,
  loadTimeoutMs: unsupported,
  toolAliases: unsupported,
  toolConfig: unsupported,
  enableFileCheckpointing: unsupported,
  perTaskStopAffordance: unsupported,
  verbatimPrompts: unsupported,
  planModeInstructions: unsupported,
  agentProgressSummaries: unsupported,
  mcpServersDelivery: unsupported,
  pluginDelivery: unsupported,
  skills: unsupported,
} satisfies { [K in keyof Options]-?: Route<K> };

function keysOf<T extends object>(value: T) {
  const keys: Extract<keyof T, string>[] = [];
  for (const key in value) keys.push(key);
  return keys;
}

export function route(options: Options) {
  // `--replay-user-messages` makes the CLI echo each message it takes in, which is how a steer is seen to land.
  const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--replay-user-messages"];
  const warnings: HarnessV1CallWarning[] = [];
  if (options.canUseTool) args.push("--permission-prompt-tool", "stdio");
  const place = <K extends keyof Options>(key: K, value: NonNullable<Options[K]>) => {
    const flags = routes[key]?.(value) ?? [];
    if (flags === "unsupported") warnings.push(unsupportedSetting(key, "a sandboxed claude CLI cannot take this Node SDK setting"));
    else args.push(...flags);
  };
  for (const key of keysOf(options)) {
    const value = options[key];
    if (value !== undefined) place(key, value);
  }
  return { args, warnings };
}
