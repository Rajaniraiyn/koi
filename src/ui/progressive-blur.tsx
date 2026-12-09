// A band behind the docked composer, over scrolling content: from the page's bottom edge up to the composer's top it
// blurs from none to full toward the bottom, so what scrolls under the composer goes soft and then fades away
// before the composer's own material takes it. `class` places and sizes it (`absolute inset-0` in the dock, the
// composer's measured height plus its inset); it comes before the composer in z-order, hides from accessibility and
// takes no presses.
// Where backdrop blurs are masked (Apple's, Android 12's, the web's): Layers of them, each twice the last and masked
// in further along. Windows draws no mask and Linux and older Android no backdrop blur: one shader blurs it
// progressively there. Without either (a GPU-less machine): the page's color fades in instead.
import { Shader, token, View, type ViewStyle } from "nsh";
import { eased } from "./gradient";
import { blurFilter, blurShader, floats, masksBlur } from "./material";

export { blurs, floats } from "./material";

// Read once, as `shaderBlurs` is: without a GPU the shader draws nothing and the fade under it shows.
const shaded = floats && !masksBlur;

const layers = [0, 1, 2, 3];

/** The page's color, clear at `from` percent of the band and whole at its bottom edge, eased (`eased`): no line where
 * it starts. */
const fade = (from: number) => `linear-gradient(to bottom, ${eased(token("background"), 0, 1, from)})`;
/** Layer `at` of the blurs comes in, eased, over its share of the band, and stays whole below it. */
const reach = (at: number) => `linear-gradient(to bottom, ${eased("#000000", 0, 1, (at / layers.length) * 100, ((at + 1) / layers.length) * 100)})`;

export function ProgressiveBlur(props: { class?: string; style?: ViewStyle }) {
  // The strongest layer, at the page's bottom edge, blurs as much as a bar's material.
  const radius = () => token("blur-bar");
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" class={`pointer-events-none ${props.class ?? ""}`} style={props.style}>
      <If when={masksBlur}>
        <Each of={layers}>
          {(layer) => (
            <View
              class="absolute inset-0"
              style={{
                backdropFilter: blurFilter(radius() / 2 ** (layers.length - 1 - layer())),
                maskImage: reach(layer()),
              }}
            />
          )}
        </Each>
        <View class="absolute inset-0" style={{ backgroundImage: fade(40) }} />
      </If>
      <If when={shaded}>
        <Shader source={blurShader} uniforms={{ tint: "#00000000", radius: radius(), ramp: 1 }} class="absolute inset-0" style={{ backgroundImage: fade(0) }} />
      </If>
    </View>
  );
}
