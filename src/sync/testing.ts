// Test helpers: waiting for a condition, and the echo harness.
import { expect } from "nsh/test";
export { echoHarnesses } from "../harness/echo";

export const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(check()).toBe(true);
};
