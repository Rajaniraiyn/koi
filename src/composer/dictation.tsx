// Dictation through the platform's recognizer (nsh-extra `Speech`); shown only where speech is recognized.
import { cleanup, signal, View } from "nsh";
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

/** Dictation into `text`, which outlives the button showing it: the composer moves its mic between the pill and the
 * card, and a session must not end with the button that started it. It goes on until `finish`, which keeps what was
 * heard in the text (to edit, send, or add to by dictating again: a new dictation joins the text it finds). */
export function createDictation(props: { text: () => string; onText: (text: string) => void }) {
  const listening = signal<SpeechSession>();
  /** The words the recognizer still revises: the running session's transcript, at the end of the text, until the
   * session ends at a pause (or `finish`) and they are final. */
  const heard = signal("");
  /** `finish` was asked: the session ending now ends dictation, then this runs (Send now's send). */
  let finishing: (() => void) | undefined;
  cleanup(() => listening()?.abort());
  const listen = () => {
    const before = props.text().trimEnd();
    const join = (said: string) => (before && said ? `${before} ${said}` : before || said);
    const session = Speech.start();
    session.on("result", ({ text, isFinal }) => {
      if (listening() !== session) return;
      heard.set(isFinal ? "" : text);
      props.onText(join(text));
    });
    session.on("end", ({ text, error }) => {
      if (listening() !== session) return;
      heard.set("");
      if (text) props.onText(join(text));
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
    listening.set(session);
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
      const session = listening();
      if (!session) return then();
      finishing = then;
      session.stop();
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
