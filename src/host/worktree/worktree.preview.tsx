// Test app: runs the isolated-checkout scenarios against real repositories (`scenarios.ts`) and says what failed.
import { mount, signal, Text, View } from "nsh";
import { scenarios } from "./scenarios";

const failures = signal<string[]>();
scenarios().then(failures.set, (error) => failures.set([String(error)]));

mount(() => (
  <View>
    <Text>{failures() ? "scenarios done" : "running"}</Text>
    <Text>{`failures ${failures()?.join(" // ") || "none"}`}</Text>
  </View>
));
