// A QR code of `value` (UnJS's uqr): drawn on a canvas, dark modules on white
// with the quiet zone scanners need whatever the theme; in a terminal, as
// half-block characters.
import { Canvas, Text } from "nsh";
import { encode, renderUnicodeCompact } from "uqr";
import { terminal } from "../lib/platform";

export function QrCode(props: { value: string; size: number; accessibilityLabel: string }) {
  if (terminal) return <Text accessibilityLabel={props.accessibilityLabel}>{renderUnicodeCompact(props.value)}</Text>;
  return (
    <Canvas
      class="rounded-(--radius)"
      style={{ width: props.size, height: props.size }}
      accessibilityLabel={props.accessibilityLabel}
      draw={(cx, { width }) => {
        const { data, size } = encode(props.value, { border: 4 });
        const module = width / size;
        cx.fillStyle = "#ffffff";
        cx.fillRect(0, 0, width, width);
        cx.fillStyle = "#000000";
        data.forEach((row, y) => row.forEach((dark, x) => dark && cx.fillRect(x * module, y * module, module + 0.5, module + 0.5)));
      }}
    />
  );
}
