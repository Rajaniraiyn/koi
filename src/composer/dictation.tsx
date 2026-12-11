// Dictation through the platform's recognizer (nsh-extra `Speech`); shown only where speech is recognized.
import { cleanup, effect, signal, untracked, View } from "nsh";
import { Button } from "nsh/base";
import { Speech, type SpeechSession } from "nsh-extra";
import { Icon } from "../ui/glyph";
import { HostProcess } from "koi-pty";
import { control, iconSize } from "../ui/scale";
import { notify } from "../ui/toast";
import { focusRing, hover, press } from "../ui/states";
import { Tip } from "../ui/button";
import * as icon from "../ui/icon";

const available = signal(false);
Speech.available().then(available.set, () => {});

const failures: Partial<Record<string, string>> = {
  "not-allowed": "Allow microphone and speech recognition access in System Settings to dictate.",
  "audio-capture": "The microphone could not be used",
  network: "Dictation needs the network",
  "language-not-supported": "Dictation does not know this language",
  failed: "Dictation stopped",
};

/** The draft a dictation writes to: the place it belongs to (`key`) and how to put text in that place's draft, whichever
 * place the composer shows by then. */
export type DictationTarget = { key: string; write: (text: string) => void };

/** Dictation into `text`, which outlives the button showing it: the composer moves its mic between the pill and the
 * card, and a session must not end with the button that started it. It goes on until `finish`, which keeps what was
 * heard in the text (to edit, send, or add to by dictating again: a new dictation joins the text it finds).
 *
 * Dictation belongs to the place it started in (`target`). When the composer comes to show another place, dictation
 * stops there, as a messenger's does when the reader goes to another chat: the recognizer is asked for its last words
 * and they are written to the place dictated in, never to the one now shown, whose mic is at rest. */
export function createDictation(props: { text: () => string; target: () => DictationTarget }) {
  /** The running session and the place it dictates into. */
  const listening = signal<{ session: SpeechSession; key: string }>();
  /** Sessions stopped by a change of place that have yet to give their last words, to the place they started in. */
  const leaving = new Set<SpeechSession>();
  /** The words the recognizer still revises: the running session's transcript, at the end of the text, until the
   * session ends at a pause (or `finish`) and they are final. */
  const heard = signal("");
  /** `finish` was asked: the session ending now ends dictation, then this runs (Send now's send). */
  let finishing: (() => void) | undefined;
  cleanup(() => {
    listening()?.session.abort();
    for (const session of leaving) session.abort();
  });
  // Another place comes to show: what runs stops, its words to go where they were said.
  effect(() => {
    const key = props.target().key;
    untracked(() => {
      const run = listening();
      if (!run || run.key === key) return;
      listening.set(undefined);
      heard.set("");
      // Its Send now was for the place it left: sending the new place's draft would be the wrong prompt.
      finishing = undefined;
      leaving.add(run.session);
      run.session.stop();
    });
  });
  const listen = () => {
    const target = props.target();
    const before = props.text().trimEnd();
    const join = (said: string) => (before && said ? `${before} ${said}` : before || said);
    const session = Speech.start();
    const mine = () => listening()?.session === session;
    session.on("result", ({ text, isFinal }) => {
      if (!mine() && !leaving.has(session)) return;
      if (mine()) heard.set(isFinal ? "" : text);
      target.write(join(text));
    });
    session.on("end", ({ text, error }) => {
      if (!mine()) {
        if (leaving.delete(session) && text) target.write(join(text));
        return;
      }
      heard.set("");
      if (text) target.write(join(text));
      // The platform's recognizer ends at a pause; dictation goes on while the user keeps talking, until Stop or Send
      // now, as a phone's assistant's does. A session that heard nothing (the user stopped talking) ends it.
      if (!finishing && !error && text) return listen();
      listening.set(undefined);
      const then = finishing;
      finishing = undefined;
      const failure = error && failures[error];
      if (failure) notify(failure, { tone: "error" });
      then?.();
    });
    listening.set({ session, key: target.key });
  };
  return {
    available,
    listening: () => listening() !== undefined,
    /** How many characters at the end of the text are still provisional (none while it does not listen). */
    provisional: () => (listening() ? heard().length : 0),
    start: () => {
      // NSH's bare AppKit development host (an app with its own nshm) has no speech usage description in its metadata.
      // macOS terminates the host when the native recognizer requests authorization there.
      if (HostProcess.isBareMacosDevHost()) {
        notify("Open the packaged Koi app to use dictation on macOS.", { tone: "error" });
        return;
      }
      finishing = undefined;
      listen();
    },
    /** Stops listening once the recognizer has the last words in the text, then runs `then`. */
    finish: (then: () => void = () => {}) => {
      const run = listening();
      if (!run) return then();
      finishing = then;
      run.session.stop();
    },
  };
}

export type Dictation = ReturnType<typeof createDictation>;

/** The mic, at rest: an icon button as attach is, where speech is recognized. The composer shows it in Send's slot
 * while there is nothing to send, else beside Send. */
export function DictationButton(props: { dictation: Dictation }) {
  return (
    <If when={props.dictation.available()}>
      <Button
        accessibilityLabel="Dictate"
        onPress={props.dictation.start}
        tooltip={<Tip label="Dictate" />}
        class={`group ${control} items-center justify-center rounded-full ${focusRing} ${hover("hover:bg-hover")} ${press.fill()} ${press.give}`}
      >
        <Icon icon={icon.microphone} size={iconSize.control} class={`text-muted-foreground ${hover("group-hover:text-foreground")}`} />
      </Button>
    </If>
  );
}

/**
 * Stop dictating, in the mic's place while it listens (content/state): the words stay in the text, to edit, send, or
 * add to with the mic again, as ChatGPT's and Claude's apps do. Its square is the one live mark of listening, so it
 * breathes while the recognizer hears (nsh's guides: "something live" moves, and rests when it stops); reduced motion
 * (Settings) holds it still. It is drawn as heavy as the outline glyphs beside it: a filled square inks more per point,
 * so it is a step under the icon's box (`iconSize.control`).
 */
export function StopDictation(props: { dictation: Dictation }) {
  return (
    <Button
      accessibilityLabel="Stop dictating"
      onPress={() => props.dictation.finish()}
      tooltip={<Tip label="Stop dictating" />}
      class={`group ${control} items-center justify-center rounded-full ${focusRing} ${hover("hover:bg-hover")} ${press.fill()} ${press.give}`}
    >
      <View class="size-3.5 animate-pulse rounded-xs bg-foreground motion-reduce:animate-none" />
    </Button>
  );
}
