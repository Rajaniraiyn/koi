import "../app/theme";
import { mount, Text, View } from "nsh";
import { inputListeners } from "../lib/input";
import { TurnUsage, SessionUsage } from "../conversation/usage";
import { Reveal } from "./reveal";

const metadata = {
  harness: "claude-code",
  model: "opus",
  costUsd: 0.0842,
  durationMs: 42_000,
  usage: { inputTokens: 12_400, outputTokens: 900, inputTokenDetails: { cacheReadTokens: 2000 } },
};

mount(() => (
  <View {...inputListeners} class="flex-1 gap-6 bg-background p-6">
    <TurnUsage metadata={metadata} />
    <Reveal label="Totals" title="Totals" trigger={<Text class="text-sm text-foreground">Totals</Text>}>
      {() => {
        const total = { messages: 3, totalTokens: 13_300, inputTokens: 12_400, outputTokens: 900, costUsd: 0.2 };
        return <SessionUsage report={{ total, models: [{ ...total, harness: "claude-code", model: "opus" }], modelsTruncated: false }} />;
      }}
    </Reveal>
  </View>
));
