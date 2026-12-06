// Motion tokens: how long each kind of change takes. A feature names a role here, never a time of its own, so the
// app's pace is set in one place (`tokens-lint.test.ts` holds the .tsx files to that). Springs time themselves and
// are not here. Reduced motion is each transition's own decision: a class transition adds `motion-reduce:transition-none`,
// a JS one reads `reduceMotion()`.

/** Milliseconds by what moves. */
export const durations = {
  /** A wash under the pointer or a press: colors and opacity settling, a grip showing. */
  quick: 150,
  /** A part changing state while it is read: a to-do's mark turning done. */
  state: 200,
  /** A shape becoming another: the composer's corners going from pill to card. */
  morph: 260,
  /** What comes in with a shape change waits this long, so it follows the shape rather than racing it. */
  beat: 60,
};

/** The transition durations as classes, written out whole so the build checks them. */
export const paced = {
  quick: "duration-150",
  state: "duration-200",
  morph: "duration-260",
};
