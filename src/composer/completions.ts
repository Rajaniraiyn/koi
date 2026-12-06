// What `/` and `@` list in the composer. Rows arrive as their sources answer; an answer for an older query is dropped.
import { signal } from "nsh";
import { chain, deleteRange, insertContent, replaceSuggestion, type RichEditorSession, type RichRange, setSuggestionOpen } from "nsh/base";
import type { Agent, FileMatch, Host, SlashCommand } from "../host";
import { agents } from "../host";
import { messageOf } from "../lib/errors";
import { fuzzyMatch, type Mention } from "./mentions";
import type { Suggestion } from "./suggestions";

const fileLimit = 30;
/** Keys a list takes from the text while it shows a row. */
export const listKeys = ["ArrowUp", "ArrowDown", "Enter", "Tab"];

export type ComposerSuggestions = {
  /** Named in the list's notes; its commands are asked once per name. */
  agent: string;
  commands: () => Promise<SlashCommand[]>;
  files: (query: string) => Promise<FileMatch[]>;
};

export const suggestionsFor = (host: Host, agent: Agent, workspace: string): ComposerSuggestions => ({
  agent: agents[agent].label,
  commands: () => host.slashCommands(agent, workspace),
  files: (query) => host.findFiles(workspace, query, fileLimit),
});

type Listing = { kind: "slash" | "mention"; range: RichRange; query: string };
type Row = { item: Suggestion; pick: () => void };

const reason = (error: unknown) => messageOf(error).replace(/\.$/, "");

/** `values` whose `name` matches `query`, best first. */
function ranked<T>(values: T[], query: string, name: (value: T) => string) {
  return values
    .flatMap((value) => {
      const match = fuzzyMatch(query, name(value));
      return match ? [{ value, ...match }] : [];
    })
    .sort((a, b) => b.score - a.score);
}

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

const commandRow = (editor: RichEditorSession, { value, indices }: { value: SlashCommand; indices: number[] }): Row => ({
  item: { id: `${value.kind}:${value.name}`, kind: value.kind, label: `/${value.name}`, labelIndices: indices.map((at) => at + 1), detail: value.description, hint: value.argumentHint },
  pick: () => editor.run(replaceSuggestion(`/${value.name} `, "slash")),
});

export function completions(editor: RichEditorSession, suggestions: () => ComposerSuggestions | undefined) {
  const listing = signal<Listing>();
  const items = signal<Suggestion[]>([]);
  const note = signal<string>();
  const highlighted = signal(0);
  let picks = new Map<string, () => void>();
  // Asked once per agent (a draft's agent can change); a failure is asked again.
  let commands: { agent: string; list: Promise<SlashCommand[]> } | undefined;
  const commandList = (source: ComposerSuggestions) => {
    if (commands?.agent !== source.agent) {
      const asked = { agent: source.agent, list: source.commands() };
      commands = asked;
      asked.list.catch(() => commands === asked && (commands = undefined));
    }
    return commands.list;
  };
  let asked = "";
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
    // The agent's CLI takes a moment to answer the first time.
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
    // The next list starts empty rather than showing these rows.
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

  const seenKeys = { slash: 0, mention: 0 };
  return {
    items,
    note,
    highlighted,
    choose,
    listed,
    listing,
    shows: () => Boolean(listing() && (items().length || note())),
    label: () => (listing()?.kind === "slash" ? "Commands" : "Files and subagents"),
    /** Call after each editor transaction. */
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
