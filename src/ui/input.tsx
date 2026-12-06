// A text field. Its look is the theme's, its border in the ring color while it
// has the focus however it got it (a text field shows where typing goes, as the
// composer's card does); the rest are the native input's props.
import { type InputProps, Input as Base } from "nsh/base";
import { controlHeight } from "./scale";

export const Input = (props: InputProps) => (
  <Base
    {...props}
    class={`${controlHeight} rounded-(--radius-control) border border-input bg-field px-3 text-sm text-foreground placeholder:text-faint focus:border-ring ${props.class ?? ""}`}
  />
);
