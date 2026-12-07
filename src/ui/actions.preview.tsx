// Test app: an item with actions (a right click's menu, a long press's sheet), a "more" button over the same actions,
// and a picker of one value; each choice is written below.
import "../app/theme";
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Copy, Pencil, Pin, Share, Shield, ShieldAlert, Trash2 } from "nsh-icon-lucide";
import { inputListeners, notePointer, pointer } from "../lib/input";
import { type ActionGroup, Actions, ActionsMenu, sheeted } from "./actions";
import { MenuTrigger } from "./menu";
import { Picker } from "./picker";

type Id = "pin" | "copy" | "share" | "rename" | "delete";
const quick = [
  { id: "pin", label: "Pin", icon: Pin },
  { id: "copy", label: "Copy", icon: Copy, shortcut: "mod+c" },
  { id: "share", label: "Share", icon: Share },
] as const;
const groups: ActionGroup<Id>[] = [
  { actions: [{ id: "rename", label: "Rename", icon: Pencil, shortcut: "f2" }] },
  { actions: [{ id: "delete", label: "Delete", icon: Trash2, destructive: true }] },
];
const modes = [
  { id: "ask", label: "Ask first", detail: "Prompts before each edit.", icon: Shield },
  { id: "auto", label: "Accept edits", detail: "Edits files without asking.", icon: ShieldAlert, destructive: true, badge: "Risky" },
];

const chose = signal("none");
const mode = signal("ask");

mount(() => (
  <View {...inputListeners} class="flex-1 gap-4 bg-background p-6">
    <Actions title="Fix the build" quick={quick} groups={groups} onSelect={(id) => chose.set(id)}>
      <View accessibilityLabel="Session row" class="rounded-(--radius) bg-card p-3">
        <Text class="text-foreground">Fix the build</Text>
      </View>
    </Actions>
    <ActionsMenu quick={quick} groups={groups} onSelect={(id) => chose.set(id)} accessibilityLabel="More" trigger={<MenuTrigger icon={Pencil} accessibilityLabel="More" />} />
    <Picker
      value={mode()}
      choices={modes}
      onChange={mode.set}
      accessibilityLabel={`Mode: ${mode()}`}
      title="Mode"
      trigger={(open) => <MenuTrigger onPress={open} label={mode()} accessibilityLabel={`Mode: ${mode()}`} chevron />}
    />
    <Text class="text-foreground">{`Chose: ${chose()}`}</Text>
    {/* A mouse on a phone: headless Android refuses a hover, so the test reports one as the root's listener would. */}
    <Button accessibilityLabel="Use a mouse" onPress={() => setTimeout(() => notePointer("mouse"), 0)}>
      <Text class="text-foreground">{`pointer ${pointer()}`}</Text>
    </Button>
    <Text class="text-foreground">{`surface ${sheeted() ? "sheet" : "anchored"}`}</Text>
  </View>
));
