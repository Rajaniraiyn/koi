// A test-only app: buttons that show a done and an error toast.
import "../app/theme";
import { mount, View } from "nsh";
import { Button } from "./button";
import { Toasts, notify } from "./toast";

mount(() => (
  <View class="flex-1 items-center justify-center gap-2 bg-background">
    <Button label="Copy" onPress={() => notify("Copied")} />
    <Button label="Fail" onPress={() => notify("Nothing to share yet", { tone: "error" })} />
    <Toasts />
  </View>
));
