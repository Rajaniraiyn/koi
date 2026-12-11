// A call whose output the store keeps apart (`ToolBody`): its page holds a preview of the same shape, which the row draws
// as it always draws an output. Opened, the row reads the whole output from the host that holds it (`Host.body`) and
// draws that in its place; closed, it holds nothing of it. Nodes: 1 resource, no computed, no effect.
import { resource, Text, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import type { ToolBody } from "../host/messages";
import { type } from "../ui/type";
import { ToolScope } from "./scope";

/** `1.4 MB`, `212 KB`: what a person reads for the size of an output. */
export const sizeLabel = (bytes: number) => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`);

/**
 * `preview` while the whole output loads (and where it cannot be had), with a line saying so; `whole` draws the output
 * once it is in. A view without a host to ask (a lone preview) keeps the preview and says what is left out.
 */
export function WholeOutput(props: { body: ToolBody; preview: JSX.Element; whole: (output: unknown) => JSX.Element | undefined }) {
  const scope = ToolScope();
  const read = resource(
    () => (scope?.host.body ? scope : undefined),
    (here) => here.host.body?.(here.session, props.body.message, props.body.part),
  );
  const note = () => {
    const size = sizeLabel(props.body.bytes);
    if (read.loading()) return `Showing the start of ${size}. Loading the rest…`;
    if (read.error() !== undefined) return `Showing the start of ${size}. The rest could not be loaded.`;
    return `Showing the start of ${size}. The rest is not kept on this device.`;
  };
  return (
    <If
      when={read()}
      else={
        <View class="gap-2">
          {props.preview}
          <Text class={`${type.meta} text-muted-foreground`}>{note()}</Text>
        </View>
      }
    >
      {(output) => props.whole(output())}
    </If>
  );
}
