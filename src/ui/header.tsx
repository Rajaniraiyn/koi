// A page's header on the desktops, the web and the terminal; iOS and Android
// show the system's, from the page's `title`.
import { Text, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Button } from "./button";

export const Header = (props: { title: string; onBack?: () => void; left?: JSX.Element; right?: JSX.Element }) => (
  <View class="min-h-(--control-touch) flex-row items-center gap-2 border-b border-border px-3">
    <If when={props.onBack}>{(back) => <Button variant="ghost" label="Back" onPress={back()} />}</If>
    {props.left}
    <Text class="line-clamp-1 flex-1 font-semibold text-foreground">{props.title}</Text>
    {props.right}
  </View>
);
