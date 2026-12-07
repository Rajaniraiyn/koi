// A turn's reply, folded (`fold.ts`): per section a summary row that opens its log, the words and calls shown either
// way, and the live tail; then a footer with the files the turn changed and what it used. Open states live in the
// disclosure store, by section key, so they survive the list reusing this cell and the session going off screen.
//
// Motion: the log opens and closes with `Collapsible`'s reveal (a spring, at once with reduced motion, and at once when a
// keyboard command flips it: `reveals`) and the chevron swaps with it; the summary's words change in place (each second
// while live: no motion, and no live region).
import { computed, Text, View } from "nsh";
import { Button as Pressable, Collapsible, TextView } from "nsh/base";
import { ChevronDown, ChevronRight, FileDiff, ListChecks, ListTodo } from "nsh-icon-lucide";
import type { AgentMessage } from "../host/messages";
import { openPanel } from "../panels";
import { display } from "../theme/preferences";
import { Button } from "../ui/button";
import { Glyph, Icon } from "../ui/glyph";
import { iconSize, smallHeight } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { focusRing, hover, press } from "../ui/states";
import { type } from "../ui/type";
import type { Approve } from "./approval";
import { disclosure, reveals, stepsOpen } from "./disclosure";
import { Counts } from "./file-changes";
import { type Block, type Files, type Fold, foldTurn, type Item, type Section, type Summary, summaryLine } from "./fold";
import { Bubble, Words } from "./message";
import { Row } from "./row";
import { ToolScope } from "./scope";
import { type Plan, summaryOf, TodoList } from "./todos";
import type { Turn } from "./turns";
import { TurnUsage, usageOf } from "./usage";
import { StepRow, thought } from "./work";

/** Log items from which its end gets a "Hide steps" button too. */
const longLog = 12;

type Handlers = { onApprove: Approve; onLink?: (url: string) => void };

/** The turn's latest plan, where it first wrote one. Closed by default: the live plan is over the composer. */
function PlanRow(props: { plan: Plan; id: string }) {
  const choices = disclosure(ToolScope());
  const open = () => choices.opened(props.id) ?? false;
  return (
    <Row
      icon={ListTodo}
      title="Plan"
      status={summaryOf(props.plan.todos)}
      detail={
        <View class="gap-2">
          <If when={props.plan.explanation}>{(why) => <Text class="text-xs text-muted-foreground">{why()}</Text>}</If>
          <TodoList todos={props.plan.todos} />
        </View>
      }
      open={open()}
      onToggle={() => choices.choose(props.id, !open())}
    />
  );
}

/** An item: a step's row, or the plan's; words are the reply's when `shown`, else interim words, quieter. */
function ItemView(props: { item: Item; shown?: boolean } & Handlers) {
  const step = () => (props.item.kind === "step" ? props.item : undefined);
  const plan = () => (props.item.kind === "plan" ? props.item : undefined);
  const words = () => (props.item.kind === "text" ? props.item : undefined);
  return (
    <If
      when={step()}
      else={
        <If
          when={plan()}
          else={
            <If when={words()}>
              {(said) => (
                <If
                  when={props.shown}
                  else={
                    <View class="py-1">
                      <TextView selectable onLinkPress={({ url }) => props.onLink?.(url)} markdown={said().text} options={{ streaming: said().streaming }} classes={thought} />
                    </View>
                  }
                >
                  <Words words={said()} onLink={props.onLink} />
                </If>
              )}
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

/**
 * A run of the log (only built once first opened, so closed history makes no rows), or an item shown either way.
 * `after` when something shows above it in its section.
 */
function BlockView(props: { block: Block; open: boolean; built: boolean; after: boolean } & Handlers) {
  const log = () => (props.block.kind === "log" ? props.block.items : undefined);
  const item = () => (props.block.kind === "shown" ? props.block.item : undefined);
  return (
    <If when={log()} else={<If when={item()}>{(shown) => <View class={props.after ? "pt-3" : ""}><ItemView item={shown()} shown onApprove={props.onApprove} onLink={props.onLink} /></View>}</If>}>
      {(items) => (
        <Collapsible
          reveal={reveals()}
          open={props.open}
          content={
            <If when={props.built}>
              <View class={props.after ? "pt-3" : ""}>
                <Each of={items()} key={(each) => each.key}>
                  {(each) => <ItemView item={each()} onApprove={props.onApprove} onLink={props.onLink} />}
                </Each>
              </View>
            </If>
          }
        />
      )}
    </If>
  );
}

/** What the summary row shows: an icon (a spinner while live), the words, the chevron when it opens a log. */
function SummaryFace(props: { summary: Summary; live: boolean; open: boolean; opens: boolean }) {
  return (
    <View class="min-w-0 shrink flex-row items-center gap-2">
      <If when={props.live} else={<Icon icon={ListChecks} size={iconSize.inline} class="text-muted-foreground" />}>
        <Spinner size={iconSize.inline} />
      </If>
      <Text class={`text-sm text-muted-foreground tabular-nums ${props.opens ? hover("group-hover:text-foreground") : ""}`}>{props.summary.clause}</Text>
      <If when={props.summary.detail.length ? props.summary.detail.join(" · ") : undefined}>
        {(detail) => <Text class="line-clamp-1 min-w-0 shrink text-sm text-muted-foreground tabular-nums">{`· ${detail()}`}</Text>}
      </If>
      <If when={props.summary.failed}>{(failed) => <Text class="text-sm text-destructive">{`· ${failed()}`}</Text>}</If>
      <If when={props.opens}>
        <Glyph icon={props.open ? ChevronDown : ChevronRight} role="mark" class="text-faint" />
      </If>
    </View>
  );
}

/**
 * One section: its steer, its summary row (with a log to open, or while live as the working line), its blocks, then
 * while live and closed the tail, and while open with a long log a "Hide steps" at its end. Keyed by section, so the
 * list reusing the cell for another turn makes a new one. `compact` keeps the summary to what matters most.
 */
function SectionView(props: { section: Section; live: boolean; waiting: boolean; seconds: number; durationMs?: number; compact: boolean; onHide: () => void } & Handlers) {
  const scope = ToolScope();
  const choices = disclosure(scope);
  const open = () => stepsOpen(scope, props.section.key);
  // Built once first opened, then kept so it can close with its reveal.
  const built = computed<boolean>((was) => was === true || open());
  const opens = () => props.section.logged > 0;
  const toggle = () => choices.choose(props.section.key, !open());
  const summary = () =>
    summaryLine(props.section.facts, { first: props.section.first, live: props.live, waiting: props.waiting, seconds: props.seconds, durationMs: props.durationMs, compact: props.compact });
  const head = () => opens() || props.live;
  const firstShown = () => props.section.blocks.findIndex((block) => block.kind === "shown");
  const tail = () => (props.live && !open() ? props.section.tail : []);
  return (
    <View>
      <If when={props.section.steer}>{(steer) => <View class="pt-3 pb-3"><Bubble text={steer().text} /></View>}</If>
      <If when={head()}>
        <If
          when={opens()}
          else={
            <View accessibilityLabel={summary().sentence} class={`${smallHeight} flex-row items-center`}>
              <SummaryFace summary={summary()} live={props.live} open={false} opens={false} />
            </View>
          }
        >
          {/* Hugs its summary, never past the thread's width. */}
          <Pressable
            onPress={toggle}
            accessibilityLabel={summary().sentence}
            accessibilityState={{ expanded: open(), busy: props.live }}
            class={`group ${smallHeight} -mx-1.5 max-w-full flex-row items-center self-start rounded-(--radius-control) px-1.5 ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
          >
            <SummaryFace summary={summary()} live={props.live} open={open()} opens />
          </Pressable>
        </If>
      </If>
      <Each of={props.section.blocks} key={(block) => block.key}>
        {(block, index) => (
          <BlockView block={block()} open={open()} built={built()} after={block().kind === "log" ? false : head() || index() > firstShown()} onApprove={props.onApprove} onLink={props.onLink} />
        )}
      </Each>
      <If when={tail().length}>
        {/* Says the step under way, not the seconds. */}
        <View accessibilityLiveRegion="polite" class={firstShown() < 0 ? "" : "pt-2"}>
          <Each of={tail()} key="index">
            {(each) => <ItemView item={each()} onApprove={props.onApprove} onLink={props.onLink} />}
          </Each>
        </View>
      </If>
      <If when={open() && props.section.logged > longLog}>
        <View class="pt-2">
          <Button label="Hide steps" variant="ghost" onPress={() => {
              choices.choose(props.section.key, false);
              props.onHide();
            }} class="self-start" />
        </View>
      </If>
    </View>
  );
}

/** The files the turn changed (opening its changes) and what it used, on one line that wraps. */
function TurnFooter(props: { turnKey: string; files: Files; usage: boolean; metadata: AgentMessage["metadata"]; modelName?: (id: string) => string }) {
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
            class={`group ${smallHeight} -mx-1.5 flex-row items-center gap-1.5 rounded-(--radius-control) px-1.5 ${hover("hover:bg-hover")} ${press.fill()} ${focusRing}`}
          >
            <Icon icon={FileDiff} size={iconSize.inline} class="text-muted-foreground" />
            <Text class={`text-xs text-foreground/80 ${hover("group-hover:text-foreground")}`}>{said()}</Text>
            <Counts added={props.files.added} removed={props.files.removed} />
          </Pressable>
        )}
      </If>
      <If when={props.usage}>
        <TurnUsage metadata={props.metadata} modelName={props.modelName} />
      </If>
    </View>
  );
}

/**
 * The agent's half of a turn. `live` while it runs (`waiting` on the user), `seconds` into it; `hold` while the reader is
 * up in it, off the end, so its words do not fold away under them (`foldTurn`). `onHide` puts the
 * turn's top in view as a long log closes from its end. `compact` is for little room: plug the conversation's
 * `compact()` from `src/ui/space.tsx` in here once it lands (regular until then).
 */
export function TurnReply(props: { turn: Turn; live: boolean; waiting: boolean; seconds: number; hold?: boolean; modelName?: (id: string) => string; onHide: () => void; compact?: boolean } & Handlers) {
  const replies = computed(() => props.turn.messages.filter((message) => message.role !== "user"), {
    equals: (a, b) => a.length === b.length && a.every((message, index) => message === b[index]),
  });
  // `hold` is read only while live, so the reader's scrolling reaches no finished turn's fold.
  const fold = computed<Fold>((before) => foldTurn(props.turn.key, replies(), { live: props.live, hold: props.live && props.hold, showReasoning: display().showReasoning }, before));
  const metadata = () => replies().findLast((message) => message.metadata)?.metadata;
  const usage = () => !!usageOf(metadata(), props.modelName);
  const footer = () => !props.live && (fold().files.count > 0 || usage());
  // A turn's time is its whole: it says so only with one section.
  const durationMs = () => (fold().sections.length === 1 ? metadata()?.durationMs : undefined);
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
              durationMs={durationMs()}
              compact={props.compact ?? false}
              onHide={props.onHide}
              onApprove={props.onApprove}
              onLink={props.onLink}
            />
          )}
        </Each>
        <If when={footer()}>
          <TurnFooter turnKey={props.turn.key} files={fold().files} usage={usage()} metadata={metadata()} modelName={props.modelName} />
        </If>
      </View>
    </If>
  );
}

/** A turn that ended in failure, with its retry. */
export function FailedTurn(props: { message: string; onRetry: () => void; retrying: boolean }) {
  return (
    <View accessibilityLiveRegion="polite" class="flex-row items-start gap-3 rounded-(--radius) border-(length:--hairline) border-border bg-down-tint px-3 py-2">
      <Text class={`min-w-0 flex-1 py-1 ${type.body} text-destructive`}>{props.message}</Text>
      <Button label="Retry" disabled={props.retrying} onPress={props.onRetry} />
    </View>
  );
}
