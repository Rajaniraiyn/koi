// What `/` and `@` offer in the composer, as the editor's suggestion plugins
// report them: `/` starting the prompt lists the agent's commands, skills and
// built-ins; `@` the workspace's files, and Claude's subagents. Each list is
// filtered as one types. What is still coming, matches nothing or fails is a
// quiet note beside the rows. Rows arrive as their sources answer (the files
// never wait for the agent's CLI, nor its subagents for a workspace's first
// walk) and an answer for an older query is dropped.
import { signal } from "nsh";
import { chain, deleteRange, insertContent, replaceSuggestion, type RichEditorSession, type RichRange, setSuggestionOpen } from "nsh/base";
import type { Agent, FileMatch, Host, SlashCommand } from "../host";
import { agents } from "../host";
import { messageOf } from "../lib/errors";
import { fuzzyMatch, type Mention } from "./mentions";
import type { Suggestion } from "./suggestions";

/** How many files `@` lists. */
const fileLimit = 30;
/** The keys a list takes from the text while it shows a row. */
export const listKeys = ["ArrowUp", "ArrowDown", "Enter", "Tab"];

/** What `/` and `@` offer: the session agent's commands, skills and subagents, and the files of its workspace. */
export type ComposerSuggestions = {
  /** The agent's name, as the list's notes say it ("No commands from Claude Code"); its commands are asked once per name. */
  agent: string;
  commands: () => Promise<SlashCommand[]>;
  files: (query: string) => Promise<FileMatch[]>;
};

/** What `agent` offers after `/` and the files after `@`, in `workspace` on `host`: a session's composer and a draft's alike. */
export const suggestionsFor = (host: Host, agent: Agent, workspace: string): ComposerSuggestions => ({
  agent: agents[agent].label,
  commands: () => host.slashCommands(agent, workspace),
  files: (query) => host.findFiles(workspace, query, fileLimit),
});

/** What `/` or `@` is listing: which, where its trigger and query are, and the query. */
type Listing = { kind: "slash" | "mention"; range: RichRange; query: string };
type Row = { item: Suggestion; pick: () => void };

/** Why a search failed, in a few words: the error's message (a mirror's says why its host refused). */
const reason = (error: unknown) => messageOf(error).replace(/\.$/, "");

/** `values` whose `name` matches `query`, best first, with where. */
function ranked<T>(values: T[], query: string, name: (value: T) => string) {
  return values
    .flatMap((value) => {
      const match = fuzzyMatch(query, name(value));
      return match ? [{ value, ...match }] : [];
    })
    .sort((a, b) => b.score - a.score);
}

/** A file's row: its name, then its folder, each with the characters matched. */
function fileRow(match: FileMatch, mention: (chip: Mention) => () => void): Row {
  const slash = match.path.lastIndexOf("/") + 1;
  const indices = match.indices ?? [];
  return {
    item: {
      id: `file:${match.path}`,
      kind: "file",
      label: match.path.slice(slash),
      labelIndices: indices.filter((at) => at >= slash).map((at) => at - slash),
      detail: slash ? match.path.slice(0, slash - 1) : undefined,
      detailIndices: indices.filter((at) => at < slash - 1),
    },
    pick: mention({ kind: "file", path: match.path }),
  };
}

/** A command's, skill's or built-in's row; picking it writes `/name ` in the trigger's place. */
const commandRow = (editor: RichEditorSession, { value, indices }: { value: SlashCommand; indices: number[] }): Row => ({
  item: { id: `${value.kind}:${value.name}`, kind: value.kind, label: `/${value.name}`, labelIndices: indices.map((at) => at + 1), detail: value.description, hint: value.argumentHint },
  pick: () => editor.run(replaceSuggestion(`/${value.name} `, "slash")),
});

export function completions(editor: RichEditorSession, suggestions: () => ComposerSuggestions | undefined) {
  const listing = signal<Listing>();
  const items = signal<Suggestion[]>([]);
  /** A quiet line under the rows, or alone: what is still coming, that nothing matched, or why nothing could. */
  const note = signal<string>();
  const highlighted = signal(0);
  /** What a row inserts, by the row's id. */
  let picks = new Map<string, () => void>();
  /** The agent's commands, asked once per agent (a draft's agent can change); a failure is asked again next time. */
  let commands: { agent: string; list: Promise<SlashCommand[]> } | undefined;
  const commandList = (source: ComposerSuggestions) => {
    if (commands?.agent !== source.agent) {
      const asked = { agent: source.agent, list: source.commands() };
      commands = asked;
      asked.list.catch(() => commands === asked && (commands = undefined));
    }
    return commands.list;
  };
  /** The query the rows are for, so an answer for an older one is dropped. */
  let asked = "";
  /** The files' search running now, which the next waits for. */
  let searching: Promise<unknown> = Promise.resolve();

  const show = (query: string, rows: Row[], done: boolean, said?: string) => {
    if (asked !== query) return;
    picks = new Map(rows.map(({ item, pick }) => [item.id, pick]));
    items.set(rows.map(({ item }) => item));
    note.set(said);
    highlighted.set(0);
    // Nothing to take: Return goes on to send or break the line. While rows may still come it waits.
    if (done || rows.length) editor.run(setSuggestionOpen(rows.length > 0, listing()?.kind));
  };

  const listCommands = (now: Listing, source: ComposerSuggestions, query: string, loaded: Promise<{ all: SlashCommand[]; failure?: string }>) => {
    // The first time, the agent's CLI starts to answer: a moment.
    if (!items().length) note.set(`Asking ${source.agent} for its commands…`);
    void loaded.then(({ all, failure }) => {
      const offered = all.filter((each) => each.kind !== "agent");
      const rows = ranked(offered, now.query, (each) => each.name).map((match) => commandRow(editor, match));
      show(query, rows, true, failure ?? (!offered.length ? `No commands from ${source.agent}` : !rows.length ? `No commands match /${now.query}` : undefined));
    });
  };

  const listMentions = (now: Listing, source: ComposerSuggestions, query: string, loaded: Promise<{ all: SlashCommand[] }>) => {
    const mention = (chip: Mention) => () =>
      editor.run(chain([deleteRange({ from: now.range.from, to: now.range.to }), insertContent([{ type: "mention", attrs: chip }, { type: "text", text: " " }])]));
    // Claude's subagents first, as `@agent-name`; then the files, as the host's index ranks them.
    const agentRows = loaded.then(({ all }) =>
      ranked(all.filter((each) => each.kind === "agent"), now.query, (each) => each.name).map(({ value, indices }): Row => ({
        item: { id: `agent:${value.name}`, kind: "agent", label: value.name, labelIndices: indices, detail: value.description },
        pick: mention({ kind: "agent", path: value.name }),
      })),
    );
    // One search at a time, the latest query's: typing fast (or over the network) skips the queries typed past.
    const turn = searching.catch(() => {}).then(() => (asked === query ? source.files(now.query) : undefined));
    searching = turn;
    const fileRows = turn.then(
      (found): { rows: Row[]; failure?: string } => ({ rows: (found ?? []).slice(0, fileLimit).map((match) => fileRow(match, mention)) }),
      (error: unknown) => ({ rows: [], failure: `Couldn't search files: ${reason(error)}` }),
    );
    let first: Row[] | undefined;
    let rest: Awaited<typeof fileRows> | undefined;
    const update = () => {
      const rows = [...(first ?? []), ...(rest?.rows ?? [])];
      const said = rest?.failure ?? (!rest ? "Searching files…" : !rows.length && first ? (now.query ? `No files match ${now.query}` : "No files") : undefined);
      // Until the files come, rows shown for the query before stay rather than blink away.
      if (rows.length || rest || !items().length) show(query, rows, Boolean(first && rest), said);
    };
    if (!items().length) note.set("Searching files…");
    void agentRows.then((rows) => ((first = rows), update()));
    void fileRows.then((found) => ((rest = found), update()));
  };

  const open = (now: Listing) => {
    const source = suggestions();
    const query = `${now.kind}:${now.query}`;
    if (asked === query || !source) return;
    asked = query;
    const loaded = commandList(source).then(
      (all): { all: SlashCommand[]; failure?: string } => ({ all }),
      (error: unknown) => ({ all: [], failure: `Couldn't list ${source.agent}'s commands: ${reason(error)}` }),
    );
    (now.kind === "slash" ? listCommands : listMentions)(now, source, query, loaded);
  };
  const close = () => {
    listing.set(undefined);
    if (!asked) return;
    // The next list starts empty, saying what it waits for, rather than showing this one's rows.
    asked = "";
    items.set([]);
    note.set(undefined);
  };
  const choose = (index: number) => {
    const item = items()[index];
    if (item) picks.get(item.id)?.();
    editor.focus();
  };
  const listed = () => Boolean(listing() && items().length);
  const press = (key: string | null | undefined) => {
    const count = items().length;
    if (key === "ArrowDown") highlighted.set((highlighted() + 1) % count);
    else if (key === "ArrowUp") highlighted.set((highlighted() - 1 + count) % count);
    else if (key === "Enter" || key === "Tab") choose(highlighted());
  };

  /** How many of each plugin's keys were seen, to act on the new ones. */
  const seenKeys = { slash: 0, mention: 0 };
  return {
    items,
    note,
    highlighted,
    choose,
    listed,
    /** The trigger the list is for, if one is open. */
    listing,
    /** The list shows: rows, or only a note (searching, nothing found, a failure). */
    shows: () => Boolean(listing() && (items().length || note())),
    label: () => (listing()?.kind === "slash" ? "Commands" : "Files and subagents"),
    /** After each of the editor's transactions: which trigger is active, what it queries, and the keys it took. */
    follow() {
      let now: Listing | undefined;
      for (const kind of ["slash", "mention"] as const) {
        const state = editor.suggestion(kind);
        const pressed = (state?.keyCount ?? 0) - seenKeys[kind];
        seenKeys[kind] = state?.keyCount ?? 0;
        // Commands start the prompt; a `/` starting a later line is text.
        if (!state?.active || !suggestions() || (kind === "slash" && state.range.from !== 1)) continue;
        now = { kind, range: state.range, query: state.query ?? "" };
        if (pressed > 0 && listed()) press(state.lastKey);
      }
      if (!now) return close();
      listing.set(now);
      open(now);
    },
  };
}
