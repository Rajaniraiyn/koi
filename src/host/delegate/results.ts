// Where a delegated task's whole outcome goes when it is longer than a tool result carries: a file on the machine the
// delegating agent runs on, which the agent reads with its own file tools, as Claude Code spills a large tool result
// to a file and answers with its path and a preview. T3 Code writes no file: `task_status` returns the whole result,
// and its follower pages a remote child's reply over in full (docs/harness-tools.md, "Long results and follow-ups").
// Koi keeps `summary` bounded, because Codex and ACP agents take a tool result whole into their context.
//
// The folder is `~/.koi/tasks/<host id>` of the host's `System`, beside the prompt attachments (`~/.koi/attachments`)
// and isolated checkouts (`~/.koi/worktrees`): on the agent's machine (an SSH machine's own home when the host runs agents there),
// outside the user's repository, so nothing lands in a diff or a commit and no `.gitignore` is needed. The app's own
// data folder would be on the wrong machine for an agent reached over SSH. The host's id keeps one host's start-up sweep
// off another's files where two share a home (a machine that runs Koi and is also reached over SSH). A file is named by
// its task id, which is unique, and goes with the task: when its session's tasks are forgotten, and on start for a file
// no task has.
import type { System } from "../system";

export type ResultFiles = {
  /** Writes `text` as task `taskId`'s whole outcome; its path. */
  write(taskId: string, text: string): Promise<string>;
  remove(path: string): Promise<void>;
  /** Removes every file whose task `keep` does not name (a crash between forgetting a task and removing its file). */
  sweep(keep: (taskId: string) => boolean): Promise<void>;
};

export function resultFiles(system: System, host: string): ResultFiles {
  const folder = `${system.home}/.koi/tasks/${encodeURIComponent(host)}`;
  const suffix = ".md";
  let made: Promise<void> | undefined;
  const remove = async (path: string) => void (await Promise.resolve(system.sandbox.deleteFile({ path })).catch(() => false));
  return {
    async write(taskId, text) {
      await (made ??= system.makeFolder(folder, 0o700).catch((error) => {
        made = undefined;
        throw error;
      }));
      const path = `${folder}/${taskId}${suffix}`;
      await system.sandbox.writeTextFile({ path, content: text });
      return path;
    },
    remove,
    async sweep(keep) {
      const entries = await Promise.resolve(system.sandbox.listDirectory({ path: folder })).catch(() => null);
      for (const entry of entries ?? []) {
        if (entry.type === "file" && entry.name.endsWith(suffix) && !keep(entry.name.slice(0, -suffix.length))) await remove(`${folder}/${entry.name}`);
      }
    },
  };
}
