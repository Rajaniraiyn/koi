// Test app: every usage surface with mock data, never a real agent: turn lines (a cache-heavy turn, one with no cost, one
// with only a token count, one that delegated, one that used nothing), the session usage dialog with one model, three
// and none, a session's details behind its title, and Settings → Usage over two machines. The buttons along the top
// switch the page, as a window the tiling manager sizes cannot grow to show them all.
import { previewHost } from "../preview";
import { mount, signal, Text, View, Scroll } from "nsh";
import type { Host, UsageOverview, UsageReport } from "../host";
import type { AgentMetadata } from "../host/messages";
import { inputListeners } from "../lib/input";
import { entryOf } from "../sidebar/machine";
import { Button } from "../ui/button";
import { SessionDetails, SessionPreview } from "../app/session-details";
import { Surface } from "../ui/material";
import { type } from "../ui/type";
import type { JSX } from "nsh/jsx-runtime";
import { Usage } from "../settings/usage";
import { type DelegatedUsage, SessionUsageDialog, SessionUsageOf, TurnCard, TurnUsage, usageOf } from "./usage";

const claude = (tokens: number, window: number) => ({
  "claude-code": { lastRequest: { tokens, cacheWrite5m: 1, cacheWrite1h: 0 }, modelId: "claude-opus-4-5", sessionModelUsage: { "claude-opus-4-5": { contextWindow: window } } },
});

const turns: { name: string; metadata?: AgentMetadata; delegated?: DelegatedUsage[] }[] = [
  {
    name: "Cache-heavy",
    metadata: {
      harness: "claude-code", model: "claude-opus-4-5", effort: "high", costUsd: 0.2814, durationMs: 22_000,
      usage: { inputTokens: 452_000, inputTokenDetails: { noCacheTokens: 6_100, cacheReadTokens: 431_500, cacheWriteTokens: 14_400 }, outputTokens: 11_200 },
      providerMetadata: claude(124_300, 200_000),
    },
  },
  {
    name: "No cost",
    metadata: {
      harness: "codex", model: "gpt-5.2-codex", effort: "medium", durationMs: 95_000,
      usage: { inputTokens: 38_200, inputTokenDetails: { cacheReadTokens: 30_000 }, outputTokens: 2_100, outputTokenDetails: { reasoningTokens: 900 } },
      providerMetadata: { codex: { threadId: "t", turnId: "u", context: { tokens: 183_000, window: 200_000 } } },
    },
  },
  { name: "Tokens only", metadata: { usage: { totalTokens: 9_800 } } },
  {
    name: "Delegated",
    metadata: { harness: "claude-code", model: "claude-sonnet-4-5", costUsd: 0.012, durationMs: 8_000, usage: { inputTokens: 3_000, outputTokens: 400 } },
    delegated: [{ hostId: "studio", machineName: "Studio", totalTokens: 48_200, costUsd: 0.09 }, { hostId: "mini", machineName: "Mini", totalTokens: 3_100 }],
  },
  { name: "Nothing used", metadata: { harness: "claude-code", model: "claude-opus-4-5", usage: { inputTokens: 0, outputTokens: 0 }, costUsd: 0 } },
];

const opus = { messages: 14, totalTokens: 1_284_000, inputTokens: 1_240_000, cacheReadTokens: 1_102_000, cacheWriteTokens: 61_000, outputTokens: 44_000, costUsd: 1.92 };
const sonnet = { messages: 9, totalTokens: 302_000, inputTokens: 291_000, cacheReadTokens: 250_000, cacheWriteTokens: 12_000, outputTokens: 11_000, costUsd: 0.31 };
const codex = { messages: 6, totalTokens: 96_000, inputTokens: 88_000, cacheReadTokens: 61_000, outputTokens: 8_000, reasoningTokens: 3_200 };
const sum = (...all: (typeof opus | typeof codex)[]) => ({
  messages: all.reduce((n, each) => n + each.messages, 0),
  totalTokens: all.reduce((n, each) => n + each.totalTokens, 0),
  inputTokens: all.reduce((n, each) => n + each.inputTokens, 0),
  cacheReadTokens: all.reduce((n, each) => n + each.cacheReadTokens, 0),
  cacheWriteTokens: all.reduce((n, each) => n + ("cacheWriteTokens" in each ? each.cacheWriteTokens : 0), 0),
  outputTokens: all.reduce((n, each) => n + each.outputTokens, 0),
  reasoningTokens: all.reduce((n, each) => n + ("reasoningTokens" in each ? each.reasoningTokens : 0), 0),
  costUsd: all.reduce((n, each) => n + ("costUsd" in each ? each.costUsd : 0), 0),
});
const reports: Record<string, UsageReport> = {
  "One model": { total: opus, models: [{ ...opus, harness: "claude-code", model: "claude-opus-4-5" }], modelsTruncated: false },
  "Three models": {
    total: sum(opus, sonnet, codex),
    models: [{ ...opus, harness: "claude-code", model: "claude-opus-4-5" }, { ...sonnet, harness: "claude-code", model: "claude-sonnet-4-5" }, { ...codex, harness: "codex", model: "gpt-5.2-codex" }],
    modelsTruncated: false,
  },
  "No usage": { total: { messages: 0 }, models: [], modelsTruncated: false },
};

const desk = previewHost({ name: "Studio" });
const report = signal("Three models");
const session = signal<string>();
/** A machine per report, so each reads its own (the usage query caches by machine and session). */
const hosts = Object.fromEntries(Object.entries(reports).map(([name, usage]): [string, Host] => [name, {
  ...desk,
  sessions: () => desk.sessions().map((info) => ({ ...info, title: "Tidy the usage charts", context: name === "No usage" ? undefined : { tokens: 151_000, window: 200_000 } })),
  usage: async () => usage,
}]));
const host = () => hosts[report()];
void desk.createSession("/home/raj/Projects/koi").then(session.set);

const today = Math.floor(Date.now() / 86_400_000);
const overview = (scale: number, models: UsageOverview["models"]): UsageOverview => {
  const days = Array.from({ length: 30 }, (_, index) => {
    const weight = 0.3 + Math.abs(Math.sin(index * 1.7)) * (index % 7 === 5 ? 0.2 : 1);
    const tokens = Math.round((scale / 30) * weight);
    return { day: today - 29 + index, total: { messages: 3, totalTokens: tokens, inputTokens: Math.round(tokens * 0.96), cacheReadTokens: Math.round(tokens * 0.84), cacheWriteTokens: Math.round(tokens * 0.04), outputTokens: Math.round(tokens * 0.04), costUsd: tokens / 900_000 } };
  });
  const total = sum(...models.map((model) => ({ messages: model.messages, totalTokens: model.totalTokens ?? 0, inputTokens: model.inputTokens ?? 0, cacheReadTokens: model.cacheReadTokens ?? 0, cacheWriteTokens: model.cacheWriteTokens ?? 0, outputTokens: model.outputTokens ?? 0, costUsd: model.costUsd ?? 0 })));
  return { total, days, models, modelsTruncated: false };
};
const reporting = (name: string, report: UsageOverview) => {
  const machine = previewHost({ name });
  machine.usageOverview = async () => report;
  return entryOf(machine, "koi");
};
const machines = [
  reporting("Studio", overview(1_400_000, [{ ...opus, harness: "claude-code", model: "claude-opus-4-5" }, { ...sonnet, harness: "claude-code", model: "claude-sonnet-4-5" }])),
  reporting("Laptop", overview(300_000, [{ ...codex, harness: "codex", model: "gpt-5.2-codex", costUsd: 0.4 }])),
  { id: "mini", kind: "koi" as const, name: "Mini", state: { error: "Connection refused" } },
];

const page = signal<"Turns" | "Turn" | "Session" | "Details" | "Settings">("Turns");
const turn = signal(turns[0].name);

/** The same content as the popup shows it, drawn in the window, which the platform's screenshot takes (a popup is a
 * surface of its own there): `Reveal`'s card at its width, and its bottom sheet at a phone's. */
function Both(props: { title?: string; card: string; children: () => JSX.Element }) {
  const body = () => (
    <>
      <If when={props.title}>{(title) => <Text class={`${type.body} font-semibold text-foreground`}>{title()}</Text>}</If>
      {props.children()}
    </>
  );
  return (
    <View class="flex-row items-start gap-4">
      <View class="gap-1"><Text class="text-xs text-muted-foreground">Card (pointer)</Text><Surface kind="popover" class={`${props.card} gap-2 rounded-(--radius) p-3`}>{body()}</Surface></View>
      <View class="flex-1 gap-1"><Text class="text-xs text-muted-foreground">Sheet (phone width)</Text><Surface kind="sheet" class="w-full max-w-96 gap-2 rounded-(--radius-pane) p-3 pb-4">{body()}</Surface></View>
    </View>
  );
}
const dialog = signal(false);

mount(() => (
  <View {...inputListeners} class="flex-1 bg-background">
    <View class="flex-row flex-wrap gap-2 border-b-(length:--hairline) border-line p-3">
      <Button label="Turns" onPress={() => page.set("Turns")} />
      <Button label="Turn" onPress={() => page.set("Turn")} />
      <Button label="Session" onPress={() => page.set("Session")} />
      <Button label="Details" onPress={() => page.set("Details")} />
      <Button label="Settings" onPress={() => page.set("Settings")} />
    </View>
    <Scroll class="flex-1" contentClass="gap-5 p-4">
      <If when={page() === "Turns"}>
        <Each of={turns} key={(turn) => turn.name}>
          {(turn) => (
            <View class="items-start gap-1">
              <Text class="text-xs font-semibold text-muted-foreground">{turn().name}</Text>
              <View class="h-10 w-full rounded-(--radius) bg-muted" />
              <TurnUsage metadata={turn().metadata} delegated={turn().delegated} />
            </View>
          )}
        </Each>
      </If>
      <If when={page() === "Turn"}>
        <View class="flex-row flex-wrap gap-2">
          <Each of={turns} key={(each) => each.name}>{(each) => <Button label={each().name} onPress={() => turn.set(each().name)} />}</Each>
        </View>
        <If when={turns.find((each) => each.name === turn())}>
          {(shown) => (
            <If when={usageOf(shown().metadata, undefined, shown().delegated)}>
              {(usage) => <Both title="Turn usage" card="w-80">{() => <TurnCard details={usage().details} />}</Both>}
            </If>
          )}
        </If>
      </If>
      <If when={page() === "Session" || page() === "Details"}>
        <View class="flex-row flex-wrap gap-2">
          <Each of={Object.keys(reports)} key={(name) => name}>{(name) => <Button label={name()} onPress={() => { report.set(name()); }} />}</Each>
          <If when={page() === "Session"}><Button label="Open dialog" onPress={() => dialog.set(true)} /></If>
        </View>
        <Text class="text-sm text-muted-foreground">{`Showing: ${report()}`}</Text>
      </If>
      <If when={page() === "Details" ? session() : undefined}>
        {(id) => (
          <If when={host().sessions().find((info) => info.id === id())}>
            {(info) => (
              <>
                <SessionPreview host={host()} session={info()} title={info().title} class="self-start" trigger={<Text class="text-base font-semibold text-foreground">{info().title}</Text>} />
                <Both card="w-80">{() => <SessionDetails host={host()} session={info()} title={info().title} />}</Both>
              </>
            )}
          </If>
        )}
      </If>
      <If when={page() === "Session" ? session() : undefined}>
        {(id) => <Both title="Session usage" card="w-80">{() => <SessionUsageOf host={host()} session={id()} />}</Both>}
      </If>
      <If when={page() === "Settings"}><Usage machines={() => machines} /></If>
    </Scroll>
    <If when={dialog() ? session() : undefined}>{(id) => <SessionUsageDialog host={host()} session={id()} onClose={() => dialog.set(false)} />}</If>
  </View>
));
