// The questions agents have asked and nobody has answered yet, on the machine that runs the agent. Each is a
// `data-question` part the user sees (and any paired device mirrors), and the agent's wait (`QuestionEvent`). The first
// answer that passes `checkAnswers` wins; a request ends once, answered or cancelled, as its part and its wait agree.
import type { QuestionEvent } from "../harness/define";
import { cancelled, checkAnswers, publicAnswers, type QuestionReply } from "../harness/question";
import { type AgentChunk } from "./messages";
import { questionChunk, type Writer } from "./chunks";

type Entry = {
  event: QuestionEvent;
  /** Where the request's part is written now: its turn's reply, or the reply of the run that asked once the turn is over; none: nowhere. */
  home: () => Writer | undefined;
  /** Who asks when it is a subagent: shown on the request. */
  agent?: string;
  /** What the request lives and dies with: the turn that asked (`owner`), or the subagent run (`event.parent`). */
  owner?: object;
};

/** `outside` patches chunks into the reply that holds a question (by its id), once its turn is through with it. */
export function questionBook(outside: (id: string, chunks: AgentChunk[]) => void) {
  const open = new Map<string, Entry>();

  /** Ends a request. A cancel (`patch`) also goes outside: its turn's reader may be gone (stopped), and would never see it. */
  function close({ event, home, agent }: Entry, reply: QuestionReply, patch = false) {
    open.delete(event.id);
    const { id, questions } = event;
    const chunk = questionChunk(id, "answers" in reply
      ? { questions, agent, status: "answered", answers: publicAnswers(questions, reply.answers) }
      : { questions, agent, status: "cancelled" });
    home()?.([chunk]);
    if (patch) outside(id, [chunk]);
    event.reply(reply);
  }

  return {
    /** Shows `event`'s request where `home` says, and waits for an answer; cancelled at once where there is no place to show it. */
    ask(event: QuestionEvent, home: () => Writer | undefined, { owner, agent }: { owner?: object; agent?: string } = {}) {
      if (open.has(event.id)) return;
      const write = home();
      if (!write) return event.reply(cancelled);
      const entry: Entry = { event, home, owner, agent };
      open.set(event.id, entry);
      write([questionChunk(event.id, { questions: event.questions, agent, status: "pending" })]);
      // The agent stopped waiting (its turn, process or signal ended): the request goes with it.
      void event.settled.then(() => open.get(event.id) === entry && close(entry, cancelled, true));
    },
    /** The user's reply to request `id`: an answer that does not fit its questions throws; a request already over (or never known) is ignored. */
    answer(id: string, reply: QuestionReply) {
      const entry = open.get(id);
      if (!entry) return;
      if ("cancelled" in reply) return close(entry, cancelled, entry.owner !== undefined);
      const checked = checkAnswers(entry.event.questions, reply.answers);
      if ("error" in checked) throw new Error(checked.error);
      close(entry, { answers: checked.answers });
    },
    /** Whether a request waits for an answer. */
    pending: () => open.size > 0,
    /** Cancels every request `ended` says is over: a turn's, a stopped run's, all of a closed session's. */
    cancel(ended: (request: { owner?: object; parent?: string }) => boolean) {
      for (const entry of [...open.values()]) if (ended({ owner: entry.owner, parent: entry.event.parent })) close(entry, cancelled, true);
    },
  };
}
export type QuestionBook = ReturnType<typeof questionBook>;
