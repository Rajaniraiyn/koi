// Dictation through the platform's recognizer (nsh-extra `Speech`); shown only where speech is recognized.
import { cleanup, signal } from "nsh";
import { Button } from "nsh/base";
import { Speech, type SpeechSession } from "nsh-extra";
import { Icon } from "../ui/glyph";
import { Mic } from "nsh-icon-lucide";
import { control, iconSize } from "../ui/scale";
import { notify } from "../ui/toast";
import { focusRing, hover, press } from "../ui/states";
import { Tip } from "../ui/button";

const available = signal(false);
Speech.available().then(available.set, () => {});

const failures: Partial<Record<string, string>> = {
  "not-allowed": "Koi may not use the microphone: allow it in the system's settings",
  "audio-capture": "The microphone could not be used",
  network: "Dictation needs the network",
  "language-not-supported": "Dictation does not know this language",
  failed: "Dictation stopped",
};

/** Dictation into `text`, which outlives the button showing it: the composer moves its mic between the pill and the
 * card, and a session must not end with the button that started it. */
export function createDictation(props: { text: () => string; onText: (text: string) => void }) {
  const listening = signal<SpeechSession>();
  cleanup(() => listening()?.abort());
  const start = () => {
    const before = props.text().trimEnd();
    const join = (said: string) => (before && said ? `${before} ${said}` : before || said);
    const session = Speech.start();
    session.on("result", ({ text }) => props.onText(join(text)));
    session.on("end", ({ text, error }) => {
      if (text) props.onText(join(text));
      if (listening() === session) listening.set(undefined);
      const failure = error && failures[error];
      if (failure) notify(failure, { tone: "error" });
    });
    listening.set(session);
  };
  return {
    available,
    listening: () => listening() !== undefined,
    toggle: () => (listening() ? listening()?.stop() : start()),
  };
}

export type Dictation = ReturnType<typeof createDictation>;

export function DictationButton(props: { dictation: Dictation }) {
  const label = () => (props.dictation.listening() ? "Stop dictation" : "Dictate");
  return (
    <If when={props.dictation.available()}>
      <Button
        accessibilityLabel={label()}
        // A toggle: listening is its pressed state (content/state), which outranks the hover wash (Input) and is heard.
        accessibilityState={{ pressed: props.dictation.listening() }}
        onPress={props.dictation.toggle}
        tooltip={<Tip label={label()} />}
        class={`group ${control} items-center justify-center rounded-full ${focusRing} ${hover("hover:bg-hover")} ${press.fill()} ${press.give} aria-pressed:bg-primary`}
      >
        {/* Listening is live, so the mic breathes while it hears (nsh's guides: "something live" moves, and rests when it
            stops); reduced motion holds it still. */}
        <Icon
          icon={Mic}
          size={iconSize.control}
          class={`text-muted-foreground ${hover("group-hover:text-foreground")} group-aria-pressed:text-primary-foreground ${props.dictation.listening() ? "animate-pulse motion-reduce:animate-none" : ""}`}
        />
      </Button>
    </If>
  );
}
