// Holds the views to the tokens: no length written out in a class (`text-[13px]`, `rounded-[10px]`, `p-[6px]`) and no
// time written out for a transition or an animation (`duration-200`, `delay: 60`). Sizes come from the theme's tokens
// and the Tailwind scale (`src/theme/tokens.ts`, `src/ui/scale.ts`, `src/ui/type.ts`), times from
// `src/ui/motion.ts`; a literal one drifts from the rest as the tokens change, which is what this catches.
import { readdir, readFile } from "fs/promises";
import { expect, test } from "nsh/test";
import { durations, paced } from "./motion";

/** `src/`: the module's own path is a file URL on some systems and a plain path (`d:/koi/…`) on Windows, where a URL's
 * `pathname` would not name it. */
const src = import.meta.url.replace(/^file:\/\//, "").replace(/[^/]*\/[^/]*$/, "");

/**
 * Literals that stay, each with its reason. `file` is relative to `src/`, `literal` the text the check found there.
 * Add one only where a token would say less than the number does. None stands now: each literal found so far had a
 * token or a step of the scale to say it.
 */
const allowed: { file: string; literal: string; why: string }[] = [];

/** Arbitrary utilities whose bare number is a factor, not a length (`scale-y-[0.45]`, `opacity-[0.35]`). */
const factors = new Set(["scale", "scale-x", "scale-y", "opacity", "z", "order", "grow", "shrink", "flex", "line-clamp", "brightness", "contrast", "saturate"]);

/** A class with an arbitrary length: a unit, or a bare number (points) for a utility that takes a length. */
const lengthClass = /(?<![\w-])((?:[a-z-]+:)*-?([a-z][a-z0-9-]*?))-\[(?:length:)?(-?\d*\.?\d+)(px|pt|rem|em)?\]/g;
/** A transition's or animation's time as a class. */
const timeClass = /(?<![\w-])(?:[a-z-]+:)*(?:duration|delay)-(?:\d+|\[[^\]]+\])/g;
/** A time written as a number in a style or an animation's options. */
const timeValue = /\b(?:transitionDuration|transitionDelay|animationDuration|animationDelay|duration|delay)\s*:\s*\d[\d_.]*(?:\s*,|\s*\}|\s*$)/gm;

/** Every `.tsx` file under `src/`, relative to it, leaving out generated types. */
async function views(dir = ""): Promise<string[]> {
  const entries = await readdir(`${src}${dir}`, { withFileTypes: true });
  const found = await Promise.all(
    entries.map((entry) => {
      const path = `${dir}${entry.name}`;
      if (entry.isDirectory()) return entry.name === ".nsh" || entry.name === "node_modules" ? [] : views(`${path}/`);
      return path.endsWith(".tsx") ? [path] : [];
    }),
  );
  return found.flat();
}

/** The literal tokens in `text`, comments left out (they may name a class to explain it). */
function literalsIn(text: string): string[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  const lengths = [...code.matchAll(lengthClass)].filter((match) => match[4] !== undefined || !factors.has(match[2])).map((match) => match[0]);
  const times = [...code.matchAll(timeClass), ...code.matchAll(timeValue)].map((match) => match[0].replace(/[\s,}]+$/, ""));
  return [...lengths, ...times];
}

test("the check finds lengths and times written out, and passes tokens and factors", () => {
  expect(literalsIn(`<View class="text-[13px] rounded-[10px] p-[6px] hover:w-[3] text-[length:22px]" />`)).toEqual([
    "text-[13px]",
    "rounded-[10px]",
    "p-[6px]",
    "hover:w-[3]",
    "text-[length:22px]",
  ]);
  expect(literalsIn(`class="transition duration-150 delay-[2s]" style={{ transitionDuration: 260 }} createMotion({ delay: 60 })`)).toEqual([
    "duration-150",
    "delay-[2s]",
    "transitionDuration: 260",
    "delay: 60",
  ]);
  expect(literalsIn(`class="h-(--control) text-(length:--text-body) scale-y-[0.45] max-w-[80%] w-0.75 \${paced.quick}" style={{ transitionDuration: durations.morph }}`)).toEqual([]);
  expect(literalsIn(`// a comment may say duration-150\n/* or w-[3px] */`)).toEqual([]);
});

test("the motion classes say the motion tokens' times", () => {
  expect(paced.quick).toBe(`duration-${durations.quick}`);
  expect(paced.state).toBe(`duration-${durations.state}`);
  expect(paced.morph).toBe(`duration-${durations.morph}`);
});

test("no view writes out a length in a class or a time for its motion", async () => {
  const files = await views();
  expect(files.length).toBeGreaterThan(50);
  const found: string[] = [];
  for (const file of files) {
    const text = await readFile(`${src}${file}`, "utf8");
    for (const literal of literalsIn(text)) if (!allowed.some((entry) => entry.file === file && entry.literal === literal)) found.push(`${file}: ${literal}`);
  }
  expect(found).toEqual([]);
});

/**
 * Class transitions that still honour reduced motion in JS (`reduceMotion() ? "" : …`), each with its reason; they move
 * to `motion-reduce:transition-none` with their owners' passes.
 */
const motionInJs: { file: string; why: string }[] = [];

// Settings axis: reduced motion is the user's, never overridden. A class transition runs on the UI thread, so the class
// itself says what reduced motion does: `motion-reduce:transition-none` beside it.
test("every class transition stops under reduced motion", async () => {
  const files = await views();
  const found: string[] = [];
  for (const file of files) {
    if (motionInJs.some((entry) => entry.file === file)) continue;
    const text = await readFile(`${src}${file}`, "utf8");
    for (const line of text.split("\n")) {
      if (/^\s*(\/\/|\*)/.test(line)) continue;
      const transitions = line.match(/(?<![\w:-])transition(?:-(?!none)[a-z]+)?(?![\w-])/g) ?? [];
      if (transitions.length && !line.includes("motion-reduce:transition-none")) found.push(`${file}: ${line.trim()}`);
    }
  }
  expect(found).toEqual([]);
});
