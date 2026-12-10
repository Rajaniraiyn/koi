// A test-only app: live time labels of each style, with switches to hide them, to cover them and to look at the
// scheduler. `time.test.ts` opens it on a manual clock set to `start`.
import "../app/theme";
import { mount, signal, Text, View } from "nsh";
import { setDisplay } from "../theme/preferences";
import { Button } from "./button";
import { ago, clockTime, duration, runningSince, timeline, TimesShown } from "./time";

/** The clock's start in the test: 23:59:58 local, two seconds before a midnight. */
const start = new Date(2026, 11, 6, 23, 59, 58).getTime();

const counts = signal(true);
const covered = signal(false);
const looked = signal("");
const begun = start - 400;

function look() {
  const { readers, armedAt } = timeline();
  looked.set(`readers ${readers} · ${armedAt === undefined ? "idle" : `armed +${armedAt - Date.now()}`}`);
}

mount(() => (
  <View class="flex-1 items-center justify-center gap-2 bg-background">
    <TimesShown.Provider value={() => !covered()}>
      <Text class="text-foreground">{`age: ${ago(start - 4 * 60_000 - 59_000)}`}</Text>
      <If when={counts()}>
        <View class="items-center gap-2">
          <Text class="text-foreground">{`took: ${duration(runningSince(begun) - begun)}`}</Text>
          <Text class="text-foreground">{`day: ${clockTime(start - 3_600_000)}`}</Text>
        </View>
      </If>
    </TimesShown.Provider>
    <Text class="text-foreground">{looked()}</Text>
    <Button label="Look" onPress={look} />
    <Button label="Counts" onPress={() => counts.update((shown) => !shown)} />
    <Button label="Cover" onPress={() => covered.update((was) => !was)} />
    <Button label="Times off" onPress={() => setDisplay({ times: "off" })} />
    <Button label="Times relative" onPress={() => setDisplay({ times: "relative" })} />
  </View>
));
