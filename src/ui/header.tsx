// A page's header. iOS and Android show the system's header from the page's `title` (`systemHeader` colors it); the
// desktops and the web show this one (`NavPage`'s `header`). In a window of the app's own it is the window's bar: it
// drags the window and clears its controls. Either way it is as tall as every header (`--bar`), short in a short room.
import { Text, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { ArrowLeft, ChevronLeft } from "nsh-icon-lucide";
import { conventions, glass, systemWindows } from "../lib/traits";
import { IconButton } from "./button";
import { bar } from "./scale";
import { TitleBar } from "./title-bar";

/**
 * The system header's look (iOS and Android), spread on a `NavPage`: the theme's title and tint, so it follows the app's
 * appearance. Material's bar is the page's surface; iOS 26's is the system's own Liquid Glass, with no fill of the app's
 * and no hairline, as its own apps' bars.
 */
export const systemHeader = glass
  ? { headerClass: "text-foreground tint-foreground", headerShadowVisible: false }
  : { headerClass: "bg-background text-foreground tint-foreground" };

export function Header(props: { title: string; onBack?: () => void; left?: JSX.Element; right?: JSX.Element }) {
  const row = () => (
    <>
      <If when={props.onBack}>{(back) => <IconButton kind="bar" icon={conventions.backIcon === "chevron" ? ChevronLeft : ArrowLeft} label="Back" onPress={back()} />}</If>
      {props.left}
      <Text role="header" class={`line-clamp-1 flex-1 font-semibold text-foreground ${conventions.titleAlign === "center" ? "text-center" : ""}`}>{props.title}</Text>
      {props.right}
    </>
  );
  // Platform class: in a window of the app's own the header is the window's bar.
  return systemWindows ? (
    <TitleBar class="border-b-(length:--hairline) border-line">{row()}</TitleBar>
  ) : (
    // The border sits under the row, as the title bar's does, so the row is exactly a header's height.
    <View class="border-b-(length:--hairline) border-line">
      <View testID="bar" class={`${bar} flex-row items-center gap-(--bar-gap) px-(--bar-inset)`}>
        {row()}
      </View>
    </View>
  );
}
