// The sizing audit: opens the main pages on a phone (Android, a finger) and on the desktops (a pointer), walks every
// pressable and icon on screen, and checks them against the scale in `src/settings/tokens.ts`. It prints the spread it
// finds (each kind's sizes across pages), so a page that drifts from the scale shows up here before a user sees it.
import { expect, open, test } from "nsh/test";
import type { Platform, ViewLayout } from "nsh/test";
import { targetTokens } from "../settings/tokens";
import { opticalScales } from "./glyph";

type App = Awaited<ReturnType<typeof open>>;

interface Scene {
  page: string;
  preview: string;
  platform: Platform;
  width: number;
  height: number;
  /** Steps that bring the page up (open the drawer, a picker). */
  go?: (app: App) => Promise<void>;
}

/** The previews' own scaffolding (buttons that switch what they show), not the app's. */
const scaffolding = /^(Open (file|changes|page|terminal|turn|plan|right panel|bottom panel)|First session|Second session|Other workspace|Draft|End turn|Show (draft|session))/;

const pressRoles = ["button", "menuitem", "menuitemradio", "option", "tab", "switch", "link", "checkbox", "radio"];
type Kind = "icon button" | "bar icon button" | "chip" | "button" | "row" | "field";
type IconRole = "bar" | "control" | "inline" | "hero";

interface Found {
  scene: string;
  kind: Kind;
  name: string;
  width: number;
  height: number;
  layout: ViewLayout;
}
interface IconFound {
  scene: string;
  role: IconRole;
  name: string;
  size: number;
}

/** The least target by input: Material's 48dp, Apple's 44pt, a pointer's 24. */
const least = (platform: Platform) => (platform === "android" ? 48 : platform === "ios" ? 44 : 24);
const touchPlatform = (platform: Platform) => platform === "android" || platform === "ios";
/** The frames a primitive draws smaller than a finger's target and tops up with hit slop (`scale.slopFor`): a chip, a
 * small control and a drawn button. */
const slopped = (platform: Platform) => {
  const scale = targetTokens(platform === "android" ? "android" : "ios", "touch");
  return [scale["control-xs"], scale["control-sm"], scale.button];
};

const visible = (app: App, selector: string, layout: ViewLayout | null, scene: Scene): layout is ViewLayout =>
  layout !== null &&
  !layout.hidden &&
  layout.width > 0 &&
  layout.height > 0 &&
  layout.x < scene.width &&
  layout.x + layout.width > 0 &&
  layout.y < scene.height &&
  layout.y + layout.height > 0 &&
  (app.viewStyle(selector)?.effectiveOpacity ?? 1) > 0.01;

/** The bars Koi draws on screen (`id:bar`: the title bar's row, a page's header). */
function bars(app: App, scene: Scene): ViewLayout[] {
  const found: ViewLayout[] = [];
  for (let n = 0; n < app.count("id:bar"); n++) {
    const selector = `id:bar >> nth=${n}`;
    const layout = app.layout(selector);
    if (visible(app, selector, layout, scene)) found.push(layout);
  }
  return found;
}

const inside = (inner: ViewLayout, outer: ViewLayout) =>
  inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;

async function audit(scene: Scene) {
  const app = await open(scene.preview, { platform: scene.platform, width: scene.width, height: scene.height });
  await app.wait(800);
  await scene.go?.(app);
  await app.wait(400);
  const name = `${scene.page} (${scene.platform} ${scene.width}x${scene.height})`;
  const barBands = bars(app, scene);
  /** A chip's frame (`--control-xs`): its icon is an inline one. */
  const chip = touchPlatform(scene.platform) ? slopped(scene.platform)[0] : targetTokens("desktop", "mouse")["control-xs"];
  // In a bar: its middle on the bar's row (a system header's items may stick out of it a little).
  const inBar = (layout: ViewLayout) =>
    barBands.some((band) => {
      const middle = layout.y + layout.height / 2;
      return middle > band.y && middle < band.y + band.height && layout.x >= band.x - 0.5 && layout.x + layout.width <= band.x + band.width + 0.5;
    });
  const controls: Found[] = [];
  const icons: IconFound[] = [];
  for (const role of [...pressRoles, "textbox"]) {
    const count = app.count(`role:${role}`);
    for (let n = 0; n < count; n++) {
      const selector = `role:${role} >> nth=${n}`;
      const layout = app.layout(selector);
      if (!visible(app, selector, layout, scene)) continue;
      const node = app.accessibility(selector) ?? undefined;
      if (node && scaffolding.test(node.name)) continue;
      // A multiline editor's text view is its caret's line, not the field (the composer's frame is measured as its own).
      if (role === "textbox" && layout.width < 40) continue;
      const iconOnly = node !== undefined && node.children.length > 0 && node.children.every((child) => child.role === "image") && layout.width <= 64;
      const kind: Kind =
        role === "textbox" ? "field" : iconOnly ? (inBar(layout) ? "bar icon button" : layout.height <= chip ? "chip" : "icon button") : layout.width >= Math.min(200, scene.width * 0.5) ? "row" : "button";
      controls.push({ scene: name, kind, name: node?.name || node?.label || role, width: Math.round(layout.width), height: Math.round(layout.height), layout });
    }
  }
  // An icon's role is the control that holds it: a bar's icon button, another icon button, a labelled button or row
  // (inline with its text); outside one, an empty state's picture or an inline mark.
  const roleIn: Record<Kind, IconRole> = { "bar icon button": "bar", "icon button": "control", chip: "inline", button: "inline", row: "inline", field: "inline" };
  for (let n = 0; n < app.count("role:image"); n++) {
    const selector = `role:image >> nth=${n}`;
    const layout = app.layout(selector);
    if (!visible(app, selector, layout, scene)) continue;
    const size = Math.round(Math.max(layout.width, layout.height));
    const holder = controls
      .filter((control) => control.scene === name && inside(layout, control.layout))
      .sort((one, other) => one.layout.width * one.layout.height - other.layout.width * other.layout.height)[0];
    const role: IconRole = holder ? roleIn[holder.kind] : size >= 28 ? "hero" : "inline";
    icons.push({ scene: name, role, name: holder?.name ?? "", size });
  }
  return { app, name, controls, icons, bars: barBands };
}

const phone = (page: string, preview: string, go?: Scene["go"]): Scene => ({ page, preview, platform: "android", width: 390, height: 844, go });
const desk = (page: string, preview: string, platform: Platform = "linux", go?: Scene["go"]): Scene => ({ page, preview, platform, width: 1200, height: 800, go });

const sendPrompt = async (app: App) => {
  await app.waitFor("label:Prompt");
  await app.type("label:Prompt", "Show me the sizes");
  await app.press("label:Send");
  await app.wait(1500);
};

const scenes: Scene[] = [
  phone("new session", "../app/app.preview.tsx"),
  phone("drawer", "../app/app.preview.tsx", (app) => app.press("label:Sessions >> nth=0")),
  phone("session", "../conversation/session.preview.tsx", sendPrompt),
  phone("composer", "../composer/composer.preview.tsx"),
  phone("model picker", "../composer/composer.preview.tsx", (app) => app.press("label:Model >> nth=0")),
  phone("settings", "../settings/settings.preview.tsx"),
  phone("sidebar", "../sidebar/list.preview.tsx"),
  phone("dock", "../panels/dock.preview.tsx"),
  desk("new session", "../app/app.preview.tsx"),
  desk("shell", "../app/shell.preview.tsx", "macos"),
  desk("session", "../conversation/session.preview.tsx", "linux", sendPrompt),
  desk("composer", "../composer/composer.preview.tsx"),
  desk("settings", "../settings/settings.preview.tsx", "macos"),
  desk("sidebar", "../sidebar/list.preview.tsx"),
  desk("dock", "../panels/dock.preview.tsx"),
];

const spread = (values: number[]) => [...new Set(values)].sort((a, b) => a - b).join("/");

function report(title: string, controls: Found[], icons: IconFound[], platform: (scene: string) => Platform) {
  const lines = [`# ${title}`];
  const kinds = [...new Set(controls.map((control) => control.kind))];
  for (const kind of kinds) {
    const of = controls.filter((control) => control.kind === kind);
    const pages = [...new Set(of.map((control) => control.scene))];
    lines.push(`${kind}: heights ${spread(of.map((control) => control.height))} across ${pages.length} pages`);
    for (const page of pages) lines.push(`  ${page}: ${spread(of.filter((control) => control.scene === page).map((control) => control.height))}`);
  }
  for (const role of ["bar", "control", "inline", "hero"]) {
    const of = icons.filter((icon) => icon.role === role);
    if (of.length === 0) continue;
    const pages = [...new Set(of.map((icon) => icon.scene))];
    lines.push(`${role} icons: ${spread(of.map((icon) => icon.size))} across ${pages.length} pages`);
    for (const page of pages) lines.push(`  ${page}: ${spread(of.filter((icon) => icon.scene === page).map((icon) => icon.size))}`);
  }
  const small = controls.filter((control) => Math.min(control.height, control.kind === "row" ? control.height : control.width) < least(platform(control.scene)));
  lines.push(`below the least target (${small.length}):`);
  for (const control of small) {
    const topped = touchPlatform(platform(control.scene)) && slopped(platform(control.scene)).includes(control.height);
    lines.push(`  ${control.scene} ${control.kind} "${control.name}" ${control.width}x${control.height}${topped ? " (a scale frame, slop tops it up)" : ""}`);
  }
  console.log(lines.join("\n"));
}

test("the pages' controls and icons, measured against the scale", async () => {
  const controls: Found[] = [];
  const icons: IconFound[] = [];
  const platformOf = new Map<string, Platform>();
  for (const scene of scenes) {
    const found = await audit(scene);
    platformOf.set(found.name, scene.platform);
    controls.push(...found.controls);
    icons.push(...found.icons);
  }
  const platform = (scene: string) => platformOf.get(scene) ?? "linux";
  report("touch (android 390x844)", controls.filter((control) => touchPlatform(platform(control.scene))), icons.filter((icon) => touchPlatform(platform(icon.scene))), platform);
  report("pointer (desktop 1200x800)", controls.filter((control) => !touchPlatform(platform(control.scene))), icons.filter((icon) => !touchPlatform(platform(icon.scene))), platform);
  // A finger's targets hold their ground: every pressable is a full target, or a scale frame its primitive tops up with
  // hit slop (a chip, a small control); a row only needs the height.
  const small = controls.filter((control) => {
    const at = platform(control.scene);
    if (!touchPlatform(at) || control.kind === "field") return false;
    const extent = control.kind === "row" ? control.height : Math.min(control.width, control.height);
    return extent < least(at) && !slopped(at).includes(control.height);
  });
  expect(small.map((control) => `${control.scene} ${control.kind} "${control.name}" ${control.width}x${control.height}`)).toEqual([]);
  // Each icon is its role's size on the scale (a bar's and an icon button's, by input), times its optical scale
  // (`glyph.tsx`'s table): a drawing that reads larger is drawn smaller, never a size of its own.
  const expected = (at: Platform, role: "bar" | "control") => {
    const scale = touchPlatform(at) ? targetTokens(at === "android" ? "android" : "ios", "touch") : targetTokens("desktop", "mouse");
    const size = role === "bar" ? scale["icon-bar"] : scale.icon;
    return opticalScales.map((optical) => Math.round(size * optical));
  };
  const off = icons.filter((icon) => (icon.role === "bar" || icon.role === "control") && !expected(platform(icon.scene), icon.role).includes(icon.size));
  expect(off.map((icon) => `${icon.scene} ${icon.role} icon in "${icon.name}" ${icon.size}`)).toEqual([]);
}, 240000);

// One header height across pages, per platform and room: the bar is the scale's (`--bar`, `--bar-short`), not a page's.
const rooms: { platform: Platform; width: number; height: number }[] = [
  { platform: "android", width: 390, height: 844 },
  { platform: "android", width: 844, height: 390 },
  { platform: "linux", width: 1400, height: 900 },
  { platform: "linux", width: 1000, height: 500 },
];
const headerPages = [
  { page: "new session", preview: "../app/app.preview.tsx" },
  { page: "settings", preview: "../settings/settings.preview.tsx" },
  { page: "shell", preview: "../app/shell.preview.tsx" },
];

test("one header height across pages, per platform and room", async () => {
  const lines: string[] = [];
  const uneven: string[] = [];
  const drawn: boolean[] = [];
  for (const room of rooms) {
    const heights = new Map<string, ViewLayout[]>();
    for (const { page, preview } of headerPages) {
      const found = await audit({ page, preview, ...room });
      heights.set(page, found.bars);
    }
    // A page Koi draws no bar on shows the system's header (a phone's portrait page), the OS's own height. The bars Koi
    // draws share one row: a window's bar holds the island's margins round it and an island's own row sits inside them,
    // so they differ in height, never in their middle line.
    const all = [...heights.values()].flat();
    const middles = new Set(all.map((band) => Math.round(band.y + band.height / 2)));
    lines.push(`${room.platform} ${room.width}x${room.height}: ${[...heights].map(([page, bands]) => `${page} ${bands.map((band) => `${Math.round(band.height)}@${Math.round(band.x)},${Math.round(band.y)}`).join(" ") || "system"}`).join(", ")}; middle ${spread([...middles])}`);
    if (middles.size > 1) uneven.push(`${room.platform} ${room.width}x${room.height}: middle ${spread([...middles])}`);
    drawn.push(all.length > 0);
  }
  console.log(`# header bars (id:bar)\n${lines.join("\n")}`);
  expect(uneven).toEqual([]);
  // The desktops always draw their own bars.
  expect(drawn.slice(2)).toEqual([true, true]);
}, 240000);
