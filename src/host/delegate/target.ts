// The machine that takes a delegated task: `startTask` makes an ordinary session in one of its workspaces, in a permission
// mode within the caller's cap, and sends the first prompt. It is idempotent on the request id, so a caller that lost the
// answer asks again and gets the same session. `taskProfile` is what a delegating machine reads to choose.
import { z } from "zod";
import { accessLevels, accessOf, modeWithin, permissionModesIn } from "../../harness/access";
import type { PermissionMode } from "../../harness/define";
import { sleep } from "../../lib/sleep";
import type { Origin } from "../messages";
import { type Actions, type SessionInfo } from "..";
import { type Agent, agentIds, agents, isAgent, type RegisteredHarnesses } from "../agents";
import type { createCatalog } from "../catalog";
import type { createDefaults } from "../defaults";
import { keptRecords, type SessionStorage } from "../session-store";
import type { System } from "../system";
import { checkoutSchema, createWorktrees, Refused, type Worktrees } from "../worktree";
import { workspaceIdentity } from "./identity";
import { DelegationError, type TaskProfile, type TaskRequest, taskRequestSchema, type TaskStart } from "./protocol";

type Deps = {
  /** Where the sessions it starts are kept: what each was started for is kept beside them. */
  storage?: SessionStorage;
  system: System;
  harnesses: RegisteredHarnesses;
  workspaces(): string[];
  defaults: Pick<ReturnType<typeof createDefaults>, "of" | "loaded">;
  catalog: Pick<ReturnType<typeof createCatalog>, "models" | "health" | "options">;
  sessions: { info(id: string): SessionInfo | undefined; set(id: string, change: Partial<SessionInfo>): void };
  actions: Pick<Actions, "createSession" | "setAgent" | "selectModel" | "setPermissionMode" | "send" | "removeSession">;
  ready: Promise<void>;
  /** Makes isolated checkouts; this machine's own unless a test gives one. */
  worktrees?: Pick<Worktrees, "prepare" | "remove"> & Partial<Pick<Worktrees, "own">>;
  /** The "Copy-on-write checkouts" setting of this machine, which makes the checkout. */
  cloneCheckouts?: () => boolean;
};

/**
 * A session a delegated task runs in, by its id: who delegated it (its agent may not delegate in turn), the request
 * (`requestKey`) that started it and the answer a repeat of that request gets. It goes with the session (`forget`).
 */
const delegatedSchema = z.object({
  from: z.object({ machine: z.string(), session: z.string() }),
  request: z.string(),
  answer: z.object({ session: z.string(), agent: z.string(), model: z.string().optional(), mode: z.string(), access: z.string(), startedAt: z.number(), checkout: checkoutSchema.optional() }),
});

/** A request's identity: its own id, within the machine and session that sent it, so two callers' ids never meet. */
/** The delegating agent the first prompt shows as its sender; none from a machine whose Koi predates it. */
const originOf = ({ from }: TaskRequest): Origin | undefined => (from.host ? { host: from.host, session: from.session, agent: from.agent, model: from.model } : undefined);

const requestKey = ({ from, clientRequestId }: TaskRequest) => `${from.machine}/${from.session}/${clientRequestId}`;

/** How long the profile waits for this launch's answer of a slow agent catalog (under the delegating side's own wait) before it lists what the last launch kept. */
const catalogWait = 6000;

export function createTarget({ storage, system, harnesses, workspaces, defaults, catalog, sessions, actions, ready, cloneCheckouts, worktrees = createWorktrees({ system, clone: cloneCheckouts }) }: Deps) {
  const delegated = keptRecords(storage, "delegated-session", delegatedSchema);
  const startedBy = (key: string) => delegated.all().find((each) => each.request === key)?.answer;
  const inFlight = new Map<string, Promise<TaskStart>>();

  async function isolate(request: TaskRequest) {
    try {
      return await worktrees.prepare({ workspace: request.workspace, title: request.title ?? request.prompt.split("\n", 1)[0].slice(0, 60), key: requestKey(request) });
    } catch (error) {
      if (error instanceof Refused) throw new DelegationError("isolation_unavailable", error.message, error.next);
      throw new DelegationError("isolation_unavailable", `Could not prepare an isolated checkout: ${error instanceof Error ? error.message : String(error)}`, 'call again with `isolation: "shared"`, or ask the user to check the repository and the disk');
    }
  }

  /** The permission modes `agent` offers in `workspace`: an ACP agent's own session modes, else the harness's fixed list. */
  async function modesOf(agent: Agent, workspace?: string): Promise<readonly PermissionMode[]> {
    const harness = harnesses[agent].harness;
    return permissionModesIn(harness, harness.nativeModes ? await catalog.options(agent, workspace).catch(() => undefined) : undefined);
  }

  async function create(request: TaskRequest): Promise<TaskStart> {
    await Promise.all([ready, defaults.loaded, delegated.loaded]);
    if (!workspaces().includes(request.workspace)) {
      throw new DelegationError("workspace_not_found", `${request.workspace} is not a workspace on this machine`, `pass one of: ${workspaces().join(", ") || "(none: the user adds a workspace first)"}`);
    }
    const agent = request.agent ?? defaults.of(request.workspace).agent;
    if (!isAgent(agent)) throw new DelegationError("unknown_agent", `This machine has no ${agent} harness`, `pass one of: ${agentIds.join(", ")}, or omit it for the machine's default`);
    const mode = modeWithin(await modesOf(agent, request.workspace), request.access);
    if (!mode) {
      throw new DelegationError("no_mode_within_cap", `${agents[agent].label} has no permission mode within "${request.access}"`, `ask for a wider runtimeMode, or pick a harness with a mode within "${request.access}"`);
    }

    const key = requestKey(request);
    const known = startedBy(key);
    const earlier = known && sessions.info(known.session);
    if (known && earlier) {
      // A start that stopped before its prompt went out is finished now; one that went out is not repeated.
      if (!earlier.hasMessages && earlier.status === "ready") await actions.send(known.session, request.prompt, [], originOf(request));
      return { ...known, access: request.access };
    }
    // TODO(t3-parity): T3 refuses `isolation: "worktree"` for a remote child; Koi prepares the checkout here, on the machine
    // that runs the child, from this machine's own clone of the repository (so its HEAD may differ from the delegating
    // session's). Reconsider if a child must start from the delegating session's exact commit.
    const checkout = request.isolation === "worktree" ? await isolate(request) : undefined;
    const session = await actions.createSession(checkout?.path ?? request.workspace);
    try {
      if (checkout) await worktrees.own?.(checkout.path, { ownerSession: session, taskId: request.clientRequestId });
      if (agent !== sessions.info(session)?.agent) await actions.setAgent(session, agent);
      await actions.setPermissionMode(session, mode.id);
      if (request.model) await actions.selectModel(session, { agent, model: request.model });
      const info = sessions.info(session);
      const startedAt = Date.now();
      const answer = { session, agent, model: info?.model, mode: mode.id, access: request.access, startedAt, checkout };
      delegated.set(session, { from: request.from, request: key, answer });
      await actions.send(session, request.prompt, [], originOf(request));
      // The sender's title wins over the prompt's first line.
      if (request.title) sessions.set(session, { title: request.title });
      return answer;
    } catch (error) {
      // A task that never started leaves no empty session behind.
      if (!delegated.get(session)) {
        await actions.removeSession(session).catch(() => {});
        // Nothing ran in a checkout that was only just made, so nothing is lost with it.
        if (checkout) await worktrees.remove(checkout.path, { discard: true }).catch(() => {});
      }
      throw error;
    }
  }

  return {
    /** Whether `session` runs a delegated task: its agent may not delegate again. */
    isDelegated: (session: string) => delegated.get(session) !== undefined,
    /** Who delegated `session`, if it runs a delegated task. */
    delegatedBy: (session: string) => delegated.get(session)?.from,
    /** The session is gone: what it was started for goes with it. */
    forget: (session: string) => delegated.remove(session),
    async startTask(input: TaskRequest): Promise<TaskStart> {
      const parsed = taskRequestSchema.safeParse(input);
      if (!parsed.success) throw new DelegationError("invalid_request", parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "), "fix the listed fields and call again");
      const request = parsed.data;
      const running = inFlight.get(requestKey(request));
      if (running) return running;
      const attempt = create(request).finally(() => inFlight.delete(requestKey(request)));
      inFlight.set(requestKey(request), attempt);
      return attempt;
    },
    async taskProfile(): Promise<TaskProfile> {
      await Promise.all([ready, defaults.loaded]);
      // A choice of harness or model needs this launch's answer: the kept one of the last launch may predate an install or a new model, and would say "not installed" or miss the model. Only a probe that outlasts the wait (or fails) falls back to the kept one.
      const patient = <T>(answer: Promise<T>, fallback: () => Promise<T>, empty: T) => {
        // The kept answer is read from disk; with none kept, `fallback` would wait for the very probe that is late, so it gets a moment.
        const kept = () => Promise.race([fallback().catch(() => empty), sleep(250).then(() => empty)]);
        return Promise.race([answer.catch(kept), sleep(catalogWait).then(kept)]);
      };
      const [list, health] = await Promise.all([
        Promise.all(workspaces().map(async (path) => ({ path, name: path.split(/[\\/]/).filter(Boolean).at(-1) ?? path, identity: await workspaceIdentity(system, path) }))),
        patient(catalog.health(false, true), () => catalog.health(), {}),
      ]);
      const chosen = defaults.of().agents;
      const agentList = await Promise.all(agentIds.map(async (agent) => {
        const [models, modes] = await Promise.all([patient(catalog.models(agent, true), () => catalog.models(agent), []), patient(modesOf(agent, list[0]?.path), async () => harnesses[agent].harness.permissionModes, harnesses[agent].harness.permissionModes)]);
        const unmapped = modes.filter((mode) => mode.unmapped);
        return {
          agent, label: agents[agent].label, installed: health[agent]?.installed ?? false, signedIn: health[agent]?.signedIn, model: chosen[agent].model,
          access: accessLevels.filter((level) => modes.some((mode) => accessOf(mode) === level)),
          constraints: [
            ...(harnesses[agent].harness.constraints ?? []),
            // An agent's own modes, each with the rung Koi read from its name (`acpModeRungs`).
            ...(harnesses[agent].harness.nativeModes ? [`Modes: ${modes.map((mode) => `${mode.label} (${accessOf(mode)})`).join(", ")}. A child gets the widest mode within its access.`] : []),
            ...(unmapped.length ? [`Unmapped mode${unmapped.length > 1 ? "s" : ""} (${unmapped.map((mode) => mode.label).join(", ")}) treated as approval-required.`] : []),
          ],
          models: models.map(({ id, label, isDefault }) => ({ id, label, isDefault })),
        };
      }));
      return { os: system.os, isolation: ["worktree"], workspaces: list, agents: agentList };
    },
  };
}
export type Target = ReturnType<typeof createTarget>;
