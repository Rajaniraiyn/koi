// A test-only app: a session's conversation over the flood harness (bills nothing), which streams a long, fast reply
// of Markdown and tool calls. Its size comes from storage (`flood`: "words,pace,every,fileLines"); Go sends the prompt.
// Once the turn ends, `result` in storage says whether every word arrived, for a test to check.
import { mount, signal, Storage, Text, View } from "nsh";
import { Button } from "nsh/base";
import { flood, floodScript } from "../harness/echo";
import { createHost } from "../host";
import { Conversation } from "./conversation";

const saved = (await Storage.getItem("flood"))?.split(",").map(Number) ?? [];
const [words = 3000, pace = 10, every = 150, fileLines = 400] = saved;
const harness = flood(words, pace, every, fileLines);
const host = createHost("preview", "preview", { "claude-code": { harness }, codex: { harness } });
const session = signal<string>();
host.createSession("/work").then(session.set);

async function go() {
  const id = session();
  if (!id) return;
  await host.send(id, "flood");
  const expected = floodScript(words, every, fileLines).text;
  const check = () => {
    const chat = host.chat(id);
    if (chat.status !== "ready") return void setTimeout(check, 50);
    const reply = chat.messages.at(-1);
    const got = reply?.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])) ?? [];
    const complete = got.length === expected.length && got.every((text, index) => text === expected[index]);
    void Storage.setItem("result", JSON.stringify({ complete, parts: got.length, expected: expected.length, chars: got.join("").length, expectedChars: expected.join("").length, error: chat.error?.message }));
  };
  check();
}

mount(() => (
  <View class="flex-1 bg-background">
    <Button accessibilityLabel="Go" class="p-2" onPress={() => void go()}>
      <Text>Go</Text>
    </Button>
    <If when={session()}>{(id) => <Conversation host={host} id={id()} />}</If>
  </View>
));
