import "../app/theme";
import { mount, Scroll, signal, Text, View } from "nsh";
import { Button } from "./button";
import { MenuTrigger } from "./menu";
import { ValueSelect } from "./select";
import { BottomSheet, SheetHost } from "./sheet";

const tall = signal(false);
const short = signal(false);
const oldGone = signal(false);
const selection = signal("normal");
const keepComposer = () => {};

mount(() => (
  <View class="flex-1 gap-3 bg-background p-5">
    <ValueSelect
      accessibilityLabel="Display density"
      items={[{ title: "Normal density", value: "normal" }, { title: "Compact density", value: "compact" }]}
      value={selection()}
      onChange={({ value }) => value && selection.set(value)}
      trigger={(press) => <MenuTrigger onPress={press} label={selection()} accessibilityLabel="Display density" chevron />}
    />
    <Button label="Tall sheet" onPress={() => { oldGone.set(false); tall.set(true); }} />
    <SheetHost.Provider value={keepComposer}>
      <BottomSheet open={tall()} onOpenChange={tall.set} onClose={() => oldGone.set(true)} accessibilityLabel="Tall sheet">
        <Scroll class="shrink" contentClass="gap-2 p-3">
          <Button label="Open next" onPress={() => { tall.set(false); short.set(true); }} />
          <View class="h-144"><Text>Long contents</Text></View>
        </Scroll>
      </BottomSheet>
      <BottomSheet open={short()} onOpenChange={short.set} accessibilityLabel="Short sheet">
        <Text class="p-4">{oldGone() ? "Previous sheet closed" : "Previous sheet still closing"}</Text>
      </BottomSheet>
    </SheetHost.Provider>
  </View>
));
