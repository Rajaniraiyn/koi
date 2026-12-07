// Dark modules on white with a quiet zone whatever the theme; half-block characters in a terminal.
import { Canvas, Text } from "nsh";
import { encode, renderUnicodeCompact } from "uqr";
import { cells } from "../lib/traits";

/** The square's side in points, by where it sits: the pairing dialog's, Settings' row beside the code, and that row stacked on a narrow page. */
export const qrSizes = { dialog: 176, beside: 112, stacked: 136 };

export function QrCode(props: { value: string; size: number; accessibilityLabel: string }) {
  if (cells) return <Text accessibilityLabel={props.accessibilityLabel}>{renderUnicodeCompact(props.value)}</Text>;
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
