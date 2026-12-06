// A test-only app: the folder picker over a made-up machine whose folders are a fixed tree (it reads no disk and runs no agent).
import { mount, signal, Text, View } from "nsh";
import { echoHarnesses } from "../harness/echo";
import { createHost } from "../host";
import { FolderPicker } from "./folder-picker";

const tree: Record<string, string[]> = {
  "/": ["home", "srv"],
  "/home": ["me"],
  "/home/me": ["projects", "notes"],
  "/home/me/projects": [],
  "/home/me/notes": [],
  "/srv": [],
};
const host = { ...createHost("preview", "preview", echoHarnesses), name: "studio", home: "/home/me", folders: async (path: string) => tree[path] ?? [] };
const chosen = signal("");
mount(() => (
  <View class="flex-1 bg-background">
    <Text>{`Chosen: ${chosen()}`}</Text>
    <FolderPicker host={host} onClose={() => {}} onChoose={(path) => chosen.set(path)} />
  </View>
));
