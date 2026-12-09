// A part of the window that fails on its own (nsh's `ErrorBoundary`): when a panel's content or a conversation turn
// throws while it renders or runs, a line in its place says so, with its error and Try again, and the rest of the
// window goes on. The error also goes to the log, so the line does not hide it.
import { ErrorBoundary, Text, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { messageOf } from "../lib/errors";
import { ActionRow } from "./action-row";
import { Button } from "./button";
import { Icon } from "./glyph";
import { iconSize } from "./scale";
import { type } from "./type";
import * as icon from "./icon";

/** `children`, or once they fail, a line saying `what` ("This panel") couldn't be shown, with Try again. */
export function Contained(props: { what: string; children: JSX.Element }) {
  return (
    <ErrorBoundary
      fallback={(error, reset) => {
        console.error(error);
        return (
          // Try again under the error in a narrow part (a dock, a phone), so the message keeps the width.
          <ActionRow
            accessibilityLiveRegion="polite"
            align="start"
            class="m-(--space-gap) rounded-(--radius) border-(length:--hairline) border-border bg-down-tint px-3 py-2"
            actions={<Button label="Try again" size="small" onPress={reset} />}
          >
            <View class="flex-row items-start gap-2">
              <Icon icon={icon.alert} size={iconSize.inline} class="mt-1 text-destructive" />
              <View selectable class="min-w-0 flex-1 py-0.5">
                <Text class={`${type.body} text-foreground`}>{`${props.what} couldn't be shown.`}</Text>
                <Text class={`${type.meta} text-muted-foreground`}>{messageOf(error)}</Text>
              </View>
            </View>
          </ActionRow>
        );
      }}
    >
      {props.children}
    </ErrorBoundary>
  );
}
