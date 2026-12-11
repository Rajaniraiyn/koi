// Sending a prompt, for a session's composer and a draft's alike: the prompt leaves the composer only once the host took it.
import { effect, signal, untracked } from "nsh";
import type { Host } from "../host";
import { messageOf } from "../lib/errors";
import { draftOf, setDraft } from "./drafts";
import { attachmentsOf, type Attachment, setAttachments } from "./files";
import type { Notice } from "./tray";

/** A prompt as the host takes it. */
export type Prompt = { text: string; files?: Attachment[] };

/** The machine's connection, while it is not up. */
function connectionNotice(host: Host): Notice | undefined {
  const connection = host.connection?.();
  if (connection === "reconnecting") return { text: `Reconnecting to ${host.name}…`, tone: "waiting" };
  if (connection === "offline") return { text: `${host.name} is offline`, tone: "error", actions: host.retry ? [{ label: "Reconnect", onPress: host.retry }] : [] };
  return undefined;
}

export function promptSender(options: {
  host: () => Host;
  key: () => string;
  /** A new conversation's workspace path: its draft lists there in the sidebar. */
  place?: () => string;
  issue?: () => Notice | undefined;
}) {
  // What a send leaves is the place's: a composer that follows the session shown (`key` changes) does not carry one session's
  // send under way, or its failure, to the next.
  const going = signal<ReadonlySet<string>>(new Set());
  const failed = signal<{ key: string; message: string }>();
  const sending = () => going().has(options.key());
  const failureOf = () => (failed()?.key === options.key() ? failed()?.message : undefined);
  const fail = (message: string) => failed.set({ key: untracked(options.key), message });
  const clear = () => failed.update((last) => (last?.key === untracked(options.key) ? undefined : last));
  const offline = () => options.host().connection?.() === "offline";
  effect(() => {
    if (options.host().connection?.() === "connected") untracked(() => failed.set(undefined));
  });

  /** Runs `go` as a send: false while another is under way, or when the host refused it (its reason is the notice). */
  const run = async (go: () => Promise<void>) => {
    const key = untracked(options.key);
    if (untracked(sending)) return false;
    clear();
    going.update((all) => new Set(all).add(key));
    try {
      await go();
      return true;
    } catch (error) {
      failed.set({ key, message: messageOf(error) });
      return false;
    } finally {
      going.update((all) => new Set([...all].filter((each) => each !== key)));
    }
  };

  const keep = (text: string) => setDraft(options.host(), options.key(), text, options.place?.());

  return {
    sending,
    offline,
    /** Send is off: a send is under way, or the machine is gone. */
    blocked: () => sending() || offline(),
    /** Says why something failed that was not a send (a queue action). */
    fail,
    run,
    draft: () => draftOf(options.host(), options.key()),
    files: () => attachmentsOf(options.host(), options.key()),
    setDraft: keep,
    setFiles: (next: Attachment[]) => {
      setAttachments(options.host(), options.key(), next);
      // Files alone make a draft, or end one.
      keep(draftOf(options.host(), options.key()));
    },
    /**
     * Sends the draft with `go`; once the host took it the draft clears (unless the user typed on) and the files that
     * went leave. False with nothing to send.
     */
    async submit(go: (prompt: Prompt) => Promise<void>) {
      const host = options.host();
      const key = options.key();
      const text = draftOf(host, key).trim();
      const files = attachmentsOf(host, key);
      if (!text && !files.length) return false;
      if (!(await run(() => go({ text, files: files.length ? files : undefined })))) return false;
      // The files leave first: a draft with files is still a draft.
      if (files.length) setAttachments(host, key, attachmentsOf(host, key).filter((image) => !files.includes(image)));
      if (draftOf(host, key).trim() === text) setDraft(host, key, "");
      return true;
    },
    /** Over the composer, in order: the machine's connection, a failed send, whatever else (`issue`). */
    notice(): Notice | undefined {
      const connection = connectionNotice(options.host());
      const message = failureOf();
      if (connection && (offline() || !message)) return connection;
      return message ? { text: message, tone: "error" } : options.issue?.();
    },
  };
}

