// A text field. Its look is the theme's; the rest are the native input's props.
import { type InputProps, Input as Base } from "nsh/base";

export const Input = (props: InputProps) => (
  <Base
    {...props}
    class={`min-h-8 rounded-(--radius-control) border border-input bg-field px-3 text-sm text-foreground placeholder:text-faint focus-visible:border-ring ${props.class ?? ""}`}
  />
);
