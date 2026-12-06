import { Text, View } from "nsh";
import { Button } from "nsh/base";
import type { Host } from "../host";
import { iconSize } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { focusRing, hover, press } from "../ui/states";

/** `waiting`: the prompt will go once it can. */
export type Notice = { text: string; tone?: "error" | "waiting"; actions?: { label: string; onPress: () => void }[] };

export function ComposerNotice(props: { notice: Notice }) {
  return (
    <View accessibilityLiveRegion="polite" class="min-h-7 flex-row flex-wrap items-center gap-x-1.5 px-1">
      <If when={props.notice.tone === "waiting"}>
        <Spinner size={iconSize.inline} />
      </If>
      <Text class={`shrink text-sm ${props.notice.tone === "error" ? "text-destructive" : "text-muted-foreground"}`}>{props.notice.text}</Text>
      <Each of={props.notice.actions ?? []} key={(action) => action.label}>
        {(action) => (
          <>
            <Text class="text-sm text-faint">·</Text>
            <Button accessibilityLabel={action().label} onPress={action().onPress} class={`rounded-(--radius-control) ${hover("hover:opacity-80")} ${press.dim()} ${focusRing}`}>
              <Text class="text-sm font-medium text-foreground">{action().label}</Text>
            </Button>
          </>
        )}
      </Each>
    </View>
  );
}

export function connectionNotice(host: Host): Notice | undefined {
  const connection = host.connection?.();
  if (connection === "reconnecting") return { text: `Reconnecting to ${host.name}…`, tone: "waiting" };
  if (connection === "offline") return { text: `${host.name} is offline`, tone: "error", actions: host.retry ? [{ label: "Reconnect", onPress: host.retry }] : [] };
  return undefined;
}
