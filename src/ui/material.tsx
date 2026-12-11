// Koi's materials: what each kind of surface is made of on each platform, so floating things look like the OS's own.
// A kind names the surface's job; the platform picks the material:
// - iOS 26 and macOS 26: Liquid Glass, which draws its own edge and depth (no fill, border or shadow over it).
// - Earlier iOS: the system's blur material under a translucent fill; earlier macOS: an NSVisualEffectView of the
//   matching AppKit role, which follows the window's appearance and the system's Reduce Transparency itself.
// - Windows: an acrylic-like in-app blur under a translucent fill, with Fluent's hairline and shadow, in the window
//   (the docked bars, dialogs, sheets); the window itself is Mica. Anchored overlays (menus, popovers, tooltips) are
//   popup windows of their own there, with nothing behind them to blur: they take Fluent's acrylic fallback, the solid
//   fill (`traits.overlaysBlur`).
// - Android: Material's elevation for depth, over a blur from Android 12 (API 31), a solid surface before it.
// - The web: the browser's backdrop blur under a translucent fill.
// - Where no backdrop blur draws (Linux's GTK, Android before 12): a GPU shader blurs the backdrop and tints it, over
//   the solid fill it falls back to where shaders do not draw. Terminals: solid themed surfaces.
// nsh reports no Reduce Transparency setting; the system materials (glass, iOS's, AppKit's) follow it themselves.
import { Shader, shadersAvailable, token, View, type Bounds, type ScrollEdgeElement, type ViewProps, type ViewStyle } from "nsh";
import { blurs, cells, elevation, glass, overlaysBlur, visualEffects } from "../lib/traits";
import { corners } from "./scale";

export { blurs, glass, masksBlur } from "../lib/traits";

/**
 * - `card`: in the page's flow (a draft's composer); never translucent.
 * - `bar`: floats over scrolling content (the docked composer, the bars above it, a jump-to-end pill).
 * - `popover`: anchored over the content (menus, lists, popovers, toasts).
 * - `tip`: a tooltip.
 * - `sheet`: the topmost decision layer (dialogs, sheets).
 */
export type MaterialKind = "card" | "bar" | "popover" | "tip" | "sheet";

/** Views float over others: everywhere but a terminal's cells. */
export const floats = !cells;
/** A shader blurs the backdrop instead (`blurShader`). Read once: it turns false only as the first shader fails to
 * find a GPU, when the solid fill under each one shows. */
export const shaderBlurs = floats && !blurs && shadersAvailable();

/**
 * A Gaussian blur of what is behind the view, `tint` over it at the tint's alpha. `ramp` 0 blurs it evenly and draws
 * it whole; 1 grows both from none at the top to full at the bottom (a progressive blur).
 */
export const blurShader = `
struct Uniforms { tint: vec4f, radius: f32, ramp: f32 }

fn shade(uv: vec2f) -> vec4f {
  let strength = mix(1.0, smoothstep(0.0, 1.0, uv.y), uniforms.ramp);
  // Taps under three points apart, so text strokes blur rather than alias into a grid.
  let step = strength * uniforms.radius / 5.0 / nsh.size;
  var sum = vec4f(0.0);
  var weight = 0.0;
  for (var x = -5; x <= 5; x++) {
    for (var y = -5; y <= 5; y++) {
      let at = vec2f(f32(x), f32(y));
      let w = exp(-dot(at, at) / 12.5);
      sum += sample_backdrop(clamp(uv + at * step, vec2f(0.0), vec2f(1.0))) * w;
      weight += w;
    }
  }
  let blurred = sum / weight;
  return vec4f(mix(blurred.rgb, uniforms.tint.rgb, uniforms.tint.a), strength);
}`;

/** The solid kinds' shader (an in-flow card's, a composer that is one): the tint alone. It reads no backdrop, so nsh
 * takes no picture of what is behind it and samples nothing, where the blur under an opaque tint would do both every
 * frame for a fill that hides them. The same uniforms as `blurShader`, so a surface that changes kind keeps its view. */
const solidShader = `
struct Uniforms { tint: vec4f, radius: f32, ramp: f32 }

fn shade(uv: vec2f) -> vec4f {
  return uniforms.tint;
}`;

/** The translucent fill over a blur, and the solid one without; `alpha` is checked for contrast in `material.test.ts`. */
export const fills = {
  card: { color: "card", alpha: 1, translucent: "bg-card", solid: "bg-card" },
  bar: { color: "card", alpha: 0.8, translucent: "bg-card/80", solid: "bg-card" },
  popover: { color: "popover", alpha: 0.85, translucent: "bg-popover/85", solid: "bg-popover" },
  tip: { color: "popover", alpha: 0.9, translucent: "bg-popover/90", solid: "bg-popover" },
  sheet: { color: "popover", alpha: 0.9, translucent: "bg-popover/90", solid: "bg-popover" },
} as const satisfies Record<MaterialKind, { color: string; alpha: number; translucent: string; solid: string }>;

/**
 * The ink of each kind, the foreground token of its fill. Text takes its color from the views around it, and a surface
 * that floats (a popover, a tooltip, a sheet, a dialog) is a window's layer of its own, outside the page's tree: a
 * `<Text>` with no color of its own in one is the engine's black, unreadable on a dark fill. Every surface sets its ink
 * (here, one place), so its text reads in each scheme and palette and a text class overrides only where it means to.
 */
const inks: Record<MaterialKind, string> = {
  card: "text-card-foreground",
  bar: "text-card-foreground",
  popover: "text-popover-foreground",
  tip: "text-popover-foreground",
  sheet: "text-popover-foreground",
};

const shadows: Record<MaterialKind, string> = { card: "shadow-sm", bar: "shadow-sm", popover: "shadow-lg", tip: "shadow-sm", sheet: "shadow-2xl" };
/** Material 3's levels, in points: an elevated card, a bottom bar or menu, a dialog. */
const elevations: Record<MaterialKind, number> = { card: 1, bar: 3, popover: 3, tip: 2, sheet: 6 };
/** The AppKit role of each kind, before macOS 26. */
const appKit = { card: undefined, bar: "headerView", popover: "popover", tip: "toolTip", sheet: "sheet" } as const;
/** iOS's material of each kind, before iOS 26: thicker as more must stay legible over what passes behind. */
const uiKit = { card: undefined, bar: "regular", popover: "thick", tip: "thick", sheet: "thick" } as const;
/** The blur's radius in `blur-bar`s; iOS applies its material in full from 30 points. */
const radii: Record<MaterialKind, number> = { card: 0, bar: 1, popover: 2, tip: 2, sheet: 2 };

/** The kinds anchored overlays are made of. */
const anchored = (kind: MaterialKind) => kind === "popover" || kind === "tip";
const translucent = (kind: MaterialKind) => kind !== "card" && floats && (overlaysBlur || !anchored(kind));
/** Liquid Glass draws it, with its own edge and depth. */
const glassy = (kind: MaterialKind) => glass && translucent(kind);
/** An NSVisualEffectView draws it (macOS before 26), where it has a view of its own (`host`: a `Surface`). */
const visualEffect = (kind: MaterialKind, host: boolean) => host && visualEffects && !glass && translucent(kind);

function fill(kind: MaterialKind, host: boolean) {
  // A shader's surface keeps the solid fill under its blur.
  if (!translucent(kind) || !blurs) return fills[kind].solid;
  if (glassy(kind) || visualEffect(kind, host)) return "bg-transparent";
  return fills[kind].translucent;
}

/** `host`: drawn by a `Surface`, which also gives Android its elevation instead of a drawn shadow. */
function look(kind: MaterialKind, host: boolean, edge?: string) {
  // Android's surfaces are bounded by their elevation, Material's way, not a hairline.
  const border = glassy(kind) || elevation ? "" : `border-(length:--hairline) ${edge ?? "border-border"}`;
  const shadow = glassy(kind) || (host && elevation) ? "" : shadows[kind];
  return `${fill(kind, host)} ${inks[kind]} ${border} ${shadow} ${corners}`;
}

/** A backdrop blur of `radius` points, none for a radius that is not a positive number (a token read before the theme
 * applies), so a style never carries `blur(NaNpx)`. */
export const blurFilter = (radius: number) => (Number.isFinite(radius) && radius > 0 ? `blur(${radius}px)` : undefined);

function style(kind: MaterialKind, host: boolean): ViewStyle | undefined {
  if (!translucent(kind)) return undefined;
  // An NSVisualEffectView draws instead of the blur; glass always carries the blur it falls back to.
  if (!blurs || visualEffect(kind, host)) return undefined;
  const blur = { backdropFilter: blurFilter(radii[kind] * token("blur-bar")) };
  return glass ? { ...blur, glassEffect: "regular" } : blur;
}

/**
 * The material as classes and a style alone, for a component that takes no more (a `Popover`'s or `Menu`'s
 * `popupClass` / `popupStyle`, a `Dialog`, a `Button`). The classes are the fill, the edge, the shadow and the OS's
 * corner curve: add the radius (`rounded-*`) and the layout. Without a view of its own, macOS before 26 draws the blur rather than an
 * NSVisualEffectView, iOS its default material and Android a drawn shadow; `Surface` draws them all.
 */
export const material = (kind: MaterialKind) => ({ class: look(kind, false), style: style(kind, false) });

/** A bottom sheet's top corners: twice a pane's, as the system's sheets round wider than the cards on them (none with
 * square corners chosen). */
export const sheetCorners = (): ViewStyle => {
  const radius = 2 * token("radius-pane");
  return { borderTopLeftRadius: radius, borderTopRightRadius: radius, borderCurve: "continuous" };
};

/**
 * A view made of the material of its kind: the fill, edge and shadow, the blur or glass, and each OS's own material
 * (an NSVisualEffectView before macOS 26, iOS's blur material, Android's elevation), or the shader's blur where no
 * backdrop blur draws. `class` gives the shape and the layout; `edge` a stronger border while it holds the focus, where
 * the material has a border.
 */
export function Surface(props: {
  kind: MaterialKind;
  class?: string;
  style?: ViewStyle;
  edge?: string;
  /** iOS 26: the scroll view it floats over, whose edge effect takes its shape. */
  scrollEdge?: ScrollEdgeElement;
} & Pick<ViewProps, "ref" | "onLayout" | "onFocusIn" | "accessibilityLabel" | "accessibilityLiveRegion" | "children">) {
  const box = {
    ref: props.ref,
    onLayout: (event: { bounds: Bounds }) => props.onLayout?.(event),
    onFocusIn: () => props.onFocusIn?.(),
    get accessibilityLabel() {
      return props.accessibilityLabel;
    },
    get accessibilityLiveRegion() {
      return props.accessibilityLiveRegion;
    },
    get class() {
      return `${look(props.kind, true, props.edge)} ${props.class ?? ""}`;
    },
    get style() {
      return { ...style(props.kind, true), ...props.style };
    },
    get ios() {
      return { backdropMaterial: glass ? undefined : uiKit[props.kind], scrollEdgeElement: props.scrollEdge };
    },
    get macos() {
      return { backdrop: visualEffect(props.kind, true) ? { material: appKit[props.kind] } : undefined };
    },
    get android() {
      return { elevation: elevations[props.kind] };
    },
  };
  if (!shaderBlurs) return <View {...box}>{props.children}</View>;
  // An in-flow card stays solid: the tint's alpha is its fill's.
  const tint = () => {
    const fill = fills[props.kind];
    const alpha = translucent(props.kind) ? fill.alpha : 1;
    return `${token(fill.color).slice(0, 7)}${Math.round(alpha * 255).toString(16).padStart(2, "0")}`;
  };
  return (
    <Shader {...box} source={translucent(props.kind) ? blurShader : solidShader} uniforms={{ tint: tint(), radius: radii[props.kind] * token("blur-bar"), ramp: 0 }}>
      {props.children}
    </Shader>
  );
}
