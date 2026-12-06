import { expect, test } from "nsh/test";
import { ageAt, fullTime, timeAt } from "./age";

const at = Date.UTC(2026, 11, 6, 12);
const minute = 60_000;
const day = 24 * 60 * minute;

test("an age is compact up to four weeks, then the day, with its year when not this one", () => {
  expect(ageAt(0, at, "en-US")).toBe("");
  expect(ageAt(at - 20_000, at, "en-US")).toBe("now");
  expect(ageAt(at - 5 * minute, at, "en-US")).toBe("5m");
  expect(ageAt(at - 3 * 60 * minute, at, "en-US")).toBe("3h");
  expect(ageAt(at - 2 * day, at, "en-US")).toBe("2d");
  expect(ageAt(at - 27 * day, at, "en-US")).toBe("3w");
  expect(ageAt(Date.UTC(2026, 2, 4, 12), at, "en-US")).toBe("Mar 4");
  expect(ageAt(Date.UTC(2025, 2, 4, 12), at, "en-US")).toBe("Mar 4, 2025");
});

test("the full time names the day, the date and the time (in the device's time zone)", () => {
  expect(fullTime(Date.UTC(2026, 2, 4, 15, 12), "en-US")).toMatch(/^Wednesday, March 4, 2026.*\d:\d\d/);
});

test("a time shows as today's time, else its day", () => {
  expect(timeAt(0, at, "en-US")).toBe("");
  // Noon here, wherever the test runs.
  const noon = new Date(2026, 11, 6, 12).getTime();
  expect(timeAt(noon - 5 * minute, noon, "en-US")).toMatch(/^11:55/);
  expect(timeAt(Date.UTC(2026, 2, 4, 12), at, "en-US")).toBe("Mar 4");
  expect(timeAt(Date.UTC(2025, 2, 4, 12), at, "en-US")).toBe("Mar 4, 2025");
});
