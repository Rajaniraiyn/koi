// A line of text, or a title over its detail, with the actions that answer it: a notice, a failed turn, a part that
// could not be shown, a queued prompt, a settings section or a machine. Where its own box is wide the actions sit in a
// row at the text's end. Under the theme's `medium` container size (600, nsh.json's `tailwind.container`) the text keeps
// its width and the actions change shape, by `narrow`:
// - `column` (the default): they stack in a column at the text's end, the first on top and each as wide as the widest,
//   so a notice's answers stay beside what they answer and leave no empty corner under the text.
// - `under`: they go under the text, in a row from its start: for a row of many small actions (a queued prompt's), which
//   a column would make taller than its text.
// The row is its own `@container`, so the choice follows the room the row has (a narrow dock on a wide screen changes
// too), with no measuring in JS. Space axis only: the actions keep their own sizes, targets and focus rings either way.
import { View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";

/** Where the text and the actions meet while side by side: centred, or at the top of a text that wraps. */
const aligns = { center: "items-center", start: "items-start" } as const;

/** The row and its actions' classes in a narrow box, by `narrow`. */
const shapes = {
  column: { row: "", text: "", actions: "@max-medium:flex-col @max-medium:flex-nowrap @max-medium:items-stretch" },
  under: { row: "@max-medium:flex-col @max-medium:items-stretch", text: "@max-medium:flex-none", actions: "@max-medium:justify-start" },
} as const;

/**
 * `children` is the text (one view, laid out as a column); `actions` stand beside it in the order given (put a dialog's
 * answers through `inDialogOrder`), and in a narrow box take the `narrow` shape. `class` is the row's box: its padding,
 * its edges and its fill, and `first:` or `last:` read among its siblings.
 */
export function ActionRow(props: {
  actions?: JSX.Element;
  align?: keyof typeof aligns;
  narrow?: keyof typeof shapes;
  class?: string;
  accessibilityLabel?: string;
  accessibilityLiveRegion?: "polite" | "assertive";
  children: JSX.Element;
}) {
  const shape = () => shapes[props.narrow ?? "column"];
  return (
    <View accessibilityLabel={props.accessibilityLabel} accessibilityLiveRegion={props.accessibilityLiveRegion} class={`@container ${props.class ?? ""}`}>
      <View class={`flex-row ${aligns[props.align ?? "center"]} gap-x-3 gap-y-1.5 ${shape().row}`}>
        <View class={`min-w-0 flex-1 ${shape().text}`}>{props.children}</View>
        <If when={props.actions}>
          {(actions) => <View class={`flex-row flex-wrap items-center justify-end gap-1 ${shape().actions}`}>{actions()}</View>}
        </If>
      </View>
    </View>
  );
}
