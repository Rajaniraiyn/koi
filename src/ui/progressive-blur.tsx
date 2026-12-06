import { token, View } from "nsh";
import { linux, terminal, windows } from "../lib/platform";

export const floats = !terminal;

export const blurs = floats && !linux;

// Windows draws no mask and Linux no backdrop blur: the background fades in alone.
const masksBlur = !windows && !linux;

const fade = (to: string) => {
  const color = token("background");
  return `linear-gradient(to bottom, ${color.slice(0, 7)}00 0%, ${color} ${to})`;
};

export const ProgressiveBlur = (props: { class?: string }) => (
  <View
    class={`pointer-events-none ${props.class ?? ""}`}
    ios={{ backdropMaterial: "regular" }}
    style={
      masksBlur
        ? { backdropFilter: `blur(${token("blur-bar")}px)`, maskImage: "linear-gradient(to bottom, transparent, black 45%)", backgroundImage: fade("90%") }
        : { backgroundImage: fade("70%") }
    }
  />
);
