// Render the turn in time order. Its activity disclosure is keyed by section, so recycled rows keep the user's choice.
import { computed, Text, View } from "nsh";
import { Button as Pressable } from "nsh/base";
import type { AgentMessage } from "../host/messages";
import { openPanel } from "../panels";
import { opensPanels } from "./file-actions";
import { display } from "../theme/preferences";
import { ActionRow } from "../ui/action-row";
import { Button } from "../ui/button";
import { Icon } from "../ui/glyph";
import { iconSize, row } from "../ui/scale";
import { Shimmer } from "../ui/shimmer";
import { Spinner } from "../ui/spinner";
import { focusRing, hover, press } from "../ui/states";
import { type } from "../ui/type";
import { AgentsRow } from "./agents-row";
import type { Approve } from "./approval";
import { disclosure } from "./disclosure";
import { Counts } from "./file-changes";
import { type Block, type Files, type Fold, foldTurn, type Item, type Section } from "./fold";
import { Bubble, Words } from "./message";
import type { OnLink } from "../app/links";
import { QuestionCard } from "./question";
import { Row } from "./row";
import { ToolScope } from "./scope";
import { type Plan, summaryOf, TodoList } from "./todos";
import type { Turn } from "./turns";
import { type DelegatedUsage, delegatedUsage, type ModelName, TurnUsage, usageOf } from "./usage";
import { StepRow, Work } from "./work";
import { duration } from "../ui/time";
import * as icon from "../ui/icon";

type Handlers = { onApprove: Approve; onLink?: OnLink };

/** The turn's latest plan, where it first wrote one. Pressed, it opens in the plan panel where the panels are (not a
 * terminal), else in place; closed by default either way: the live plan is over the composer. */
function PlanRow(props: { plan: Plan; id: string }) {
  const scope = ToolScope();
  const choices = disclosure(scope);
  const open = () => choices.opened(props.id) ?? false;
  const inPanel = () => (scope && opensPanels(scope) ? () => openPanel(scope.host, scope.session, { kind: "plan" }) : undefined);
  return (
    <Row
      icon={icon.plan}
      title="Plan"
      description={inPanel() ? "Opens in the plan panel" : undefined}
      status={summaryOf(props.plan.todos)}
      onPress={inPanel()}
      detail={() => (
        <View class="gap-2">
          <If when={props.plan.explanation}>{(why) => <Text class="text-xs text-muted-foreground">{why()}</Text>}</If>
          <TodoList todos={props.plan.todos} />
        </View>
      )}
      open={open()}
      onToggle={() => choices.choose(props.id, !open())}
    />
  );
}

/** An item: a step's row, the plan's, an agent's question, a reply's agents; narration keeps the same presentation throughout the turn. */
function ItemView(props: { item: Item } & Handlers) {
  const step = () => (props.item.kind === "step" ? props.item : undefined);
  const plan = () => (props.item.kind === "plan" ? props.item : undefined);
  const words = () => (props.item.kind === "text" ? props.item : undefined);
  const asking = () => (props.item.kind === "question" ? props.item : undefined);
  const agents = () => (props.item.kind === "agents" ? props.item : undefined);
  return (
    <If
      when={step()}
      else={
        <If
          when={plan()}
          else={
            <If
              when={words()}
              else={
                <If when={asking()} else={<If when={agents()}>{(each) => <AgentsRow id={each().key} ids={each().ids} />}</If>}>
                  {(each) => <QuestionCard id={each().id} state={each().state} />}
                </If>
              }
            >
              {(said) => <Words words={said()} onLink={props.onLink} />}
            </If>
          }
        >
          {(each) => <PlanRow plan={each().plan} id={each().key} />}
        </If>
      }
    >
      {(each) => <StepRow step={each().step} id={each().key} onApprove={props.onApprove} />}
    </If>
  );
}

/** Groups and narration retain their place around each steer and reply. */
function SectionView(props: { section: Section; live: boolean; waiting: boolean; seconds: number; onHide: () => void } & Handlers) {
  const status = () => props.waiting ? "Waiting for you" : `Working for ${duration(props.seconds * 1000)}`;
  return (
    <View class="gap-2">
      <If when={props.section.steer}>{(steer) => <Bubble text={steer().text} files={steer().files} />}</If>
      <Each of={props.section.blocks} key={(block) => block.key}>
        {(block) => <BlockView block={block()} onHide={props.onHide} onApprove={props.onApprove} onLink={props.onLink} />}
      </Each>
      {/* Last, where the reply grows: the eye follows the newest step down to what is still going on, as a terminal's
          prompt waits under its output. */}
      <If when={props.live}>
        <View accessibilityLabel={status()} accessibilityState={{ busy: true }} class={`${row} flex-row items-center gap-2`}>
          <Spinner size={iconSize.inline} />
          <Shimmer live={!props.waiting}>
            <Text class="text-sm text-muted-foreground tabular-nums">{status()}</Text>
          </Shimmer>
        </View>
      </If>
    </View>
  );
}

function BlockView(props: { block: Block; onHide: () => void } & Handlers) {
  const log = () => props.block.kind === "log" ? props.block : undefined;
  const shown = () => props.block.kind === "shown" ? props.block.item : undefined;
  return (
    <If when={log()} else={<If when={shown()}>{(item) => <ItemView item={item()} onApprove={props.onApprove} onLink={props.onLink} />}</If>}>
      {(block) => <Work id={block().key} steps={block().items.map(({ step }) => step)} onApprove={props.onApprove} onHide={props.onHide} />}
    </If>
  );
}

/** Every footer item is at least a target high (`--target`: a pointer's least, a finger's full), as the usage trigger is
 * (`ui/reveal`), and centred in the row, so items of different content share one centre line at every size. */
const footerItem = "min-h-(--target) flex-row items-center";

/** The files the turn changed (opening its changes) and what it used, on one line that wraps. */
function TurnFooter(props: { turnKey: string; files: Files; usage: boolean; metadata: AgentMessage["metadata"]; delegated: DelegatedUsage[]; modelName?: ModelName }) {
  const scope = ToolScope();
  const changed = () => (props.files.count && scope ? scope : undefined);
  const said = () => `${props.files.count} file${props.files.count === 1 ? "" : "s"} changed`;
  return (
    <View class="flex-row flex-wrap items-center gap-x-3 gap-y-1">
      <If when={changed()}>
        {(at) => (
          <Pressable
            onPress={() => openPanel(at().host, at().session, { kind: "changes", turn: props.turnKey })}
            accessibilityLabel={`${said()}, ${props.files.added} lines added, ${props.files.removed} removed`}
            class={`group ${footerItem} -mx-1.5 gap-1.5 rounded-(--radius-control) px-1.5 ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
          >
            <Icon icon={icon.diff} size={iconSize.inline} class="text-muted-foreground" />
            <Text class={`text-xs text-foreground/80 ${hover("group-hover:text-foreground")}`}>{said()}</Text>
            <Counts added={props.files.added} removed={props.files.removed} />
          </Pressable>
        )}
      </If>
      <If when={props.usage}>
        <TurnUsage metadata={props.metadata} delegated={props.delegated} modelName={props.modelName} />
      </If>
    </View>
  );
}

/**
 * The agent’s half of a turn. `onHide` puts the turn’s top in view as a long group closes from its end.
 */
export function TurnReply(props: { turn: Turn; live: boolean; waiting: boolean; seconds: number; modelName?: ModelName; onHide: () => void } & Handlers) {
  const replies = computed(() => props.turn.messages.filter((message) => message.role !== "user"), {
    equals: (a, b) => a.length === b.length && a.every((message, index) => message === b[index]),
  });
  const fold = computed<Fold>((before) => foldTurn(props.turn.key, replies(), { live: props.live, showReasoning: display().showReasoning, activity: display().activity }, before));
  const metadata = () => replies().findLast((message) => message.metadata)?.metadata;
  const delegated = computed(() => delegatedUsage(replies()));
  const usage = () => !!usageOf(metadata(), props.modelName, delegated());
  const footer = () => !props.live && (fold().files.count > 0 || usage());
  return (
    <If when={fold().sections.length || footer()}>
      <View class="gap-3">
        <Each of={fold().sections} key={(section) => section.key}>
          {(section, index) => (
            <SectionView
              section={section()}
              live={props.live && index() === fold().sections.length - 1}
              waiting={props.waiting}
              seconds={props.seconds}
              onHide={props.onHide}
              onApprove={props.onApprove}
              onLink={props.onLink}
            />
          )}
        </Each>
        <If when={footer()}>
          <TurnFooter turnKey={props.turn.key} files={fold().files} usage={usage()} metadata={metadata()} delegated={delegated()} modelName={props.modelName} />
        </If>
      </View>
    </If>
  );
}

/** A turn that ended in failure, with its retry: beside the message, or under it in a narrow thread. */
export function FailedTurn(props: { message: string; onRetry: () => void; retrying: boolean }) {
  return (
    <ActionRow
      accessibilityLiveRegion="polite"
      align="start"
      class="rounded-(--radius) border-(length:--hairline) border-border bg-down-tint px-3 py-2"
      actions={<Button label="Retry" disabled={props.retrying} onPress={props.onRetry} />}
    >
      <Text class={`py-1 ${type.body} text-destructive`}>{props.message}</Text>
    </ActionRow>
  );
}
