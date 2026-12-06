// Dictation: a microphone button that turns what the user says into the
// prompt, through the platform's own recognizer (nsh-extra's `Speech`: macOS,
// iOS, Android, Windows and browsers with the Web Speech API). It shows only
// where speech is recognized (not on Linux or in a terminal). What is said
// joins what was typed before it, growing as the recognizer hears; a second
// press stops listening and keeps the transcript.
import { cleanup, signal } from "nsh";
import { Button } from "nsh/base";
import { Speech, type SpeechSession } from "nsh-extra";
import { Icon } from "nsh-icon";
import { Mic } from "nsh-icon-lucide";
import { focusRing } from "../ui/focus-ring";
import { Tip } from "../ui/icon-button";
import { control, iconSize } from "../ui/scale";
import { notify } from "../ui/toast";

/** Whether speech is recognized here, asked once. */
const available = signal(false);
Speech.available().then(available.set, () => {});

const failures: Partial<Record<string, string>> = {
  "not-allowed": "Koi may not use the microphone: allow it in the system's settings",
  "audio-capture": "The microphone could not be used",
  network: "Dictation needs the network",
  "language-not-supported": "Dictation does not know this language",
  failed: "Dictation stopped",
};

/** Dictates into `text`: calls `onText` with what was typed before and the transcript so far. */
export function DictationButton(props: { text: string; onText: (text: string) => void }) {
  const listening = signal<SpeechSession>();
  const stop = () => listening()?.stop();
  cleanup(() => listening()?.abort());
  const start = () => {
    const before = props.text.trimEnd();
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
  return (
    <If when={available()}>
      <Button
        accessibilityLabel={listening() ? "Stop dictation" : "Dictate"}
        onPress={() => (listening() ? stop() : start())}
        tooltip={<Tip label={listening() ? "Stop dictation" : "Dictate"} />}
        class={`group ${control} items-center justify-center rounded-(--radius-control) ${focusRing} ${listening() ? "bg-primary" : "hover:bg-hover active:bg-selected"}`}
      >
        <Icon icon={Mic} size={iconSize.base} class={listening() ? "text-primary-foreground" : "text-muted-foreground group-hover:text-foreground"} />
      </Button>
    </If>
  );
}
