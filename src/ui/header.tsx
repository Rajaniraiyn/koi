// A page's header. iOS and Android show the system's header from the page's `title` (`systemHeader` colors it); the
// desktops and the web show this one (`NavPage`'s `header`). In a window of the app's own it is the window's bar: it
// drags the window and clears its controls. Either way it is as tall as every header (`headerHeight`), short in a short room.
import { Text, View } from "nsh";
import { isAvailable as hasWindow } from "nsh/desktop";
import type { JSX } from "nsh/jsx-runtime";
import { ArrowLeft, ChevronLeft } from "nsh-icon-lucide";
import { conventions } from "../lib/traits";
import { IconButton } from "./button";
import { headerHeight, TitleBar } from "./title-bar";

/** The system header's colors (iOS and Android): the theme's, so it follows the app's appearance rather than the platform default. */
export const systemHeader = "bg-background text-foreground tint-foreground";

export function Header(props: { title: string; onBack?: () => void; left?: JSX.Element; right?: JSX.Element }) {
  const row = () => (
    <>
      <If when={props.onBack}>{(back) => <IconButton kind="bar" icon={conventions.backIcon === "chevron" ? ChevronLeft : ArrowLeft} label="Back" onPress={back()} />}</If>
      {props.left}
      <Text role="header" class={`line-clamp-1 flex-1 font-semibold text-foreground ${conventions.titleAlign === "center" ? "text-center" : ""}`}>{props.title}</Text>
      {props.right}
    </>
  );
  return hasWindow ? (
    <TitleBar class="border-b border-line">{row()}</TitleBar>
  ) : (
    // The border sits under the row, as the title bar's does, so the row is exactly a header's height.
    <View class="border-b border-line">
      <View testID="bar" class="flex-row items-center gap-(--bar-gap) px-(--bar-inset)" style={{ minHeight: headerHeight() }}>
        {row()}
      </View>
    </View>
  );
}
