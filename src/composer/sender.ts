// What sending a prompt is, once, for a session's composer and a draft's alike:
// the prompt leaves the composer only once the host took it. While the machine
// reconnects it waits; when it fails (offline, refused) the text and images stay
// and why shows over the composer, ahead of whatever else the composer has to
// say (`issue`: an agent that cannot run). `sending` and `offline` switch Send off.
import { effect, signal, untracked } from "nsh";
import type { Host } from "../host";
import { messageOf } from "../lib/errors";
import { draftOf, setDraft } from "./drafts";
import { attachmentsOf, type ImageAttachment, setAttachments } from "./images";
import { connectionNotice, type Notice } from "./notice";

/** A prompt as the host takes it. */
export type Prompt = { text: string; images?: ImageAttachment[] };

export function promptSender(options: {
  host: () => Host;
  /** Where the draft and its images are kept: the session's id, or a draft's key. */
  key: () => string;
  /** What else the composer says while nothing else is wrong (an agent's health). */
  issue?: () => Notice | undefined;
}) {
  const sending = signal(false);
  const failure = signal<string>();
  const offline = () => options.host().connection?.() === "offline";
  // Once the machine is back, what failed before is stale.
  effect(() => {
    if (options.host().connection?.() === "connected") untracked(() => failure.set(undefined));
  });

  /** Runs `go` as a send: false while another is under way, or when the host refused it (its reason is the notice). */
  const run = async (go: () => Promise<void>) => {
    if (sending()) return false;
    failure.set(undefined);
    sending.set(true);
    try {
      await go();
      return true;
    } catch (error) {
      failure.set(messageOf(error));
      return false;
    } finally {
      sending.set(false);
    }
  };

  return {
    sending,
    offline,
    /** Send is off: a send is under way, or the machine is gone. */
    blocked: () => sending() || offline(),
    /** Says why something failed that was not a send (a queue action). */
    fail: (message: string) => failure.set(message),
    run,
    /** The draft and the images waiting for it. */
    draft: () => draftOf(options.host(), options.key()),
    images: () => attachmentsOf(options.host(), options.key()),
    setImages: (next: ImageAttachment[]) => setAttachments(options.host(), options.key(), next),
    /**
     * Sends the draft with `go`; once the host took it the draft clears (unless the user typed on) and the images that
     * went leave. `images: false` leaves them for the next prompt (a steer). False with nothing to send.
     */
    async submit(go: (prompt: Prompt) => Promise<void>, { images: take = true } = {}) {
      const host = options.host();
      const key = options.key();
      const text = draftOf(host, key).trim();
      const images = take ? attachmentsOf(host, key) : [];
      if (!text && !images.length) return false;
      if (!(await run(() => go({ text, images: images.length ? images : undefined })))) return false;
      if (draftOf(host, key).trim() === text) setDraft(host, key, "");
      if (images.length) setAttachments(host, key, attachmentsOf(host, key).filter((image) => !images.includes(image)));
      return true;
    },
    /** Over the composer, in order: the machine's connection, a failed send, whatever else (`issue`). */
    notice(): Notice | undefined {
      const connection = connectionNotice(options.host());
      const failed = failure();
      if (connection && (offline() || !failed)) return connection;
      return failed ? { text: failed, tone: "error" } : options.issue?.();
    },
  };
}

export type PromptSender = ReturnType<typeof promptSender>;
