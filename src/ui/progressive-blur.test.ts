import { expect, open, test } from "nsh/test";
import { blurPlan, layerShares, sweepFalloff } from "./progressive-blur";

/** A gradient's stops as alpha (0 to 1) at percent. */
const stops = (gradient: string) =>
  [...gradient.matchAll(/#[0-9a-f]{6}([0-9a-f]{2}) ([\d.]+)%/g)].map((match) => ({ alpha: parseInt(match[1] ?? "0", 16) / 255, at: Number(match[2]) }));
const near = (value: number, to: number) => Math.abs(value - to) < 1e-9;

test("the layers double, weakest first, and stacked whole they blur the radius asked for, not more", () => {
  expect(layerShares.length).toBe(3);
  for (let at = 1; at < layerShares.length; at++) expect(near((layerShares[at] ?? 0) / (layerShares[at - 1] ?? 1), 2)).toBe(true);
  expect(near(Math.hypot(...layerShares), 1)).toBe(true);
});

test("a still band falls off over all of it: each layer comes in over its third, eased, and stays whole to the edge", () => {
  const plan = blurPlan({ side: "bottom", radius: 24, swept: false, tint: { color: "#101010", alpha: 1, from: 0.4 } });
  expect(plan.length).toBe(1);
  expect(plan.ramp).toBe(100);
  expect(plan.layers.map((layer) => layer.radius)).toEqual(layerShares.map((share) => share * 24));
  plan.layers.forEach((layer, at) => {
    expect(layer.mask.startsWith("linear-gradient(to bottom, ")).toBe(true);
    const points = stops(layer.mask);
    // Nine stops (eight eased segments), from clear where its third starts to whole where it ends: the next one starts
    // where this one is whole, so no stretch of the band lies between layers.
    expect(points.length).toBe(9);
    expect(near(points[0]?.at ?? -1, (at / 3) * 100)).toBe(true);
    expect(near(points.at(-1)?.at ?? -1, ((at + 1) / 3) * 100)).toBe(true);
    expect([points[0]?.alpha, points.at(-1)?.alpha]).toEqual([0, 1]);
  });
  // Opaque at the edge, clear two fifths of the way in.
  const tint = stops(plan.tint ?? "");
  expect([tint[0]?.at, tint[0]?.alpha, tint.at(-1)?.at, tint.at(-1)?.alpha]).toEqual([40, 0, 100, 1]);
});

test("every fade is eased: it leaves and reaches each end flat, so no line shows where it starts or ends", () => {
  const plan = blurPlan({ side: "bottom", radius: 24, swept: false, tint: { color: "#101010", alpha: 1, from: 0 } });
  for (const gradient of [...plan.layers.map((layer) => layer.mask), plan.tint ?? ""]) {
    const points = stops(gradient);
    const first = (points[1]?.alpha ?? 0) - (points[0]?.alpha ?? 0);
    const middle = (points[5]?.alpha ?? 0) - (points[4]?.alpha ?? 0);
    const last = (points[8]?.alpha ?? 0) - (points[7]?.alpha ?? 0);
    // A straight fade climbs an eighth every segment; smoothstep a fiftieth at the ends and three times that mid-way.
    expect(first < middle / 4 && last < middle / 4).toBe(true);
  }
});

test("a swept band is the box's length of full blur trailed by its falloff, which the layers and the tint fall off over", () => {
  const plan = blurPlan({ side: "left", radius: 24, swept: true, tint: { color: "#101010", alpha: 0.72, from: 0 } });
  expect(plan.length).toBe(1 + sweepFalloff);
  expect(near(plan.ramp, (sweepFalloff / (1 + sweepFalloff)) * 100)).toBe(true);
  // Toward the edge it is strongest at, so the far end of the band (0 %) is where it is clear.
  for (const layer of plan.layers) expect(layer.mask.startsWith("linear-gradient(to left, ")).toBe(true);
  // The strongest layer, and so the blur, is whole from the end of the falloff: over the box once the band covers it.
  expect(near(stops(plan.layers.at(-1)?.mask ?? "").at(-1)?.at ?? -1, plan.ramp)).toBe(true);
  const tint = stops(plan.tint ?? "");
  expect(tint[0]?.at).toBe(0);
  expect(near(tint.at(-1)?.at ?? -1, plan.ramp)).toBe(true);
  expect(Math.round((tint.at(-1)?.alpha ?? 0) * 255)).toBe(Math.round(0.72 * 255));
});

test("no tint draws nothing over the blur", () => {
  expect(blurPlan({ side: "right", radius: 12, swept: true }).tint).toBeUndefined();
});

// Masked layers (Apple's, Android 12's, the web's) or one shader (Windows, Linux): each draws the band and the
// swept and even blurs, and steps of the value move them without a render of their own.
test("each platform draws the still band and the swept blurs over the whole box", async () => {
  for (const platform of ["ios", "android", "web", "windows", "linux", "macos"] as const) {
    const app = await open("./progressive-blur.preview.tsx", { platform, width: 900, height: 800 });
    await app.waitFor("id:blur band");
    for (const id of ["id:blur From the leading edge", "id:blur From the trailing edge", "id:blur Even"]) expect([platform, app.count(id)]).toEqual([platform, 1]);
    // The band reaches a gap above the composer it lies behind.
    const band = app.layout("id:blur band");
    expect([platform, (band?.height ?? 0) > 112]).toEqual([platform, true]);
    await app.press("role:button[50%]");
    await app.press("role:button[Sweep]");
  }
});
