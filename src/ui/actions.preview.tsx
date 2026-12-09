// Test app: an item with actions (a right click's menu, a long press's sheet), a "more" button over the same actions,
// a short picker, a long one and a select of one value each; each choice is written below.
import "../app/theme";
import { keymap, mount, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { inputListeners, notePointer, pointer } from "../lib/input";
import { type ActionGroup, Actions, ActionsMenu } from "./actions";
import { MenuTrigger } from "./menu";
import { ChoiceRow, Picker, PickerPanel } from "./picker";
import { ValueSelect } from "./select";
import { overlayForm } from "./surface";
import * as icon from "./icon";

type Id = "pin" | "copy" | "share" | "rename" | "delete";
const quick = [
  { id: "pin", label: "Pin", icon: icon.pin },
  { id: "copy", label: "Copy", icon: icon.copy, shortcut: "mod+c" },
  { id: "share", label: "Share", icon: icon.share },
] as const;
const groups: ActionGroup<Id>[] = [
  { actions: [{ id: "rename", label: "Rename", icon: icon.edit, shortcut: "f2" }] },
  { actions: [{ id: "delete", label: "Delete", icon: icon.remove, destructive: true }] },
];
const modes = [
  { id: "ask", label: "Ask first", detail: "Prompts before each edit.", icon: icon.permission },
  { id: "auto", label: "Accept edits", detail: "Edits files without asking.", icon: icon.permissionRisky, destructive: true, badge: "Risky" },
];

const sizes = Array.from({ length: 9 }, (_, index) => ({ id: `s${index + 1}`, label: `Size ${index + 1}` }));
const themes = [
  { value: "light", title: "Light" },
  { value: "dark", title: "Dark" },
  { value: "system", title: "System" },
];

const chose = signal("none");
const mode = signal("ask");
const size = signal("s1");
const theme = signal("system");
const effort = signal("medium");
const effortOpen = signal(false);
// A shortcut opens a choice, as the composer's Mod+Shift+M opens the model picker: the keyboard's opening.
keymap.bind("mod+shift+e", () => effortOpen.set(true));

mount(() => (
  <View {...inputListeners} class="flex-1 bg-background">
    {/* A short room (a phone on its side) scrolls the probes rather than squeezing them. */}
    <Scroll class="flex-1" contentClass="gap-4 p-6">
    <Actions title="Fix the build" quick={quick} groups={groups} onSelect={(id) => chose.set(id)}>
      <View accessibilityLabel="Session row" class="rounded-(--radius) bg-card p-3">
        <Text class="text-foreground">Fix the build</Text>
      </View>
    </Actions>
    <ActionsMenu quick={quick} groups={groups} onSelect={(id) => chose.set(id)} accessibilityLabel="More" trigger={<MenuTrigger icon={icon.edit} accessibilityLabel="More" />} />
    <Picker
      value={mode()}
      choices={modes}
      onChange={mode.set}
      accessibilityLabel={`Mode: ${mode()}`}
      title="Mode"
      trigger={(open) => <MenuTrigger onPress={open} label={mode()} accessibilityLabel={`Mode: ${mode()}`} chevron />}
    />
    <Picker
      value={size()}
      choices={sizes}
      onChange={size.set}
      accessibilityLabel={`Size: ${size()}`}
      title="Size"
      trigger={(open) => <MenuTrigger onPress={open} label={size()} accessibilityLabel={`Size: ${size()}`} chevron />}
    />
    <PickerPanel
      open={effortOpen()}
      onOpenChange={effortOpen.set}
      accessibilityLabel="Effort"
      title="Effort"
      long={false}
      trigger={(open) => <MenuTrigger onPress={open} label={effort()} accessibilityLabel={`Effort: ${effort()}`} chevron />}
    >
      {() => (
        <Each of={["low", "medium", "high"]}>
          {(level) => <ChoiceRow choice={{ id: level(), label: level() }} checked={effort() === level()} onPress={() => (effort.set(level()), effortOpen.set(false))} />}
        </Each>
      )}
    </PickerPanel>
    <ValueSelect
      items={themes}
      value={theme()}
      onChange={({ value }) => value && theme.set(value)}
      accessibilityLabel="Theme"
      trigger={(open) => <MenuTrigger onPress={open} label={theme()} accessibilityLabel={`Theme: ${theme()}`} chevron />}
    />
    <Text class="text-foreground">{`Chose: ${chose()}`}</Text>
    {/* A mouse on a phone: headless Android refuses a hover, so the test reports one as the root's listener would. */}
    <Button accessibilityLabel="Use a mouse" onPress={() => setTimeout(() => notePointer("mouse"), 0)}>
      <Text class="text-foreground">{`pointer ${pointer()}`}</Text>
    </Button>
    <Text class="text-foreground">{`surface ${overlayForm("actions") === "popup" ? "anchored" : "sheet"}`}</Text>
    </Scroll>
  </View>
));
