// An agent's question in the transcript (`data-question`, harness/question.ts): a card to answer while it is pending, a
// row with the answers read-only after. One card for every agent. Each question is free text, one choice or several, with an
// "other" answer where the agent allows one; the card sends all of its answers at once, or skips them all.
// Input axis: the rows take the list row's height (a finger's target after a touch); a choice is a native radio or
// checkbox (arrows and Space on a keyboard, named for a screen reader), the card wraps in a narrow room.
import { Scroll, signal, Text, View, type Signal } from "nsh";
import { Checkbox, Radio, RadioGroup, Toolbar } from "nsh/base";
import { answerText, checkAnswers, isFreeText, type Answers, type Question, type QuestionReply, type QuestionState } from "../harness/question";
import { Button, inDialogOrder } from "../ui/button";
import { feedback } from "../ui/feedback";
import { Icon } from "../ui/glyph";
import { Input } from "../ui/input";
import { material } from "../ui/material";
import { iconSize } from "../ui/scale";
import { messageOf } from "../lib/errors";
import { focusRing, hover, press } from "../ui/states";
import { type } from "../ui/type";
import { AnswerBelow } from "./answer-below";
import { disclosure } from "./disclosure";
import { Row } from "./row";
import { ToolScope } from "./scope";
import * as icon from "../ui/icon";

/** What the user has chosen or typed for one question so far. */
type Field = { picked: Signal<string[]>; custom: Signal<string>; other: Signal<boolean> };
/** The fields of the requests still open, by request id: a row recycled for another turn keeps what was typed. */
const drafts = new Map<string, Map<string, Field>>();

function fieldsOf(id: string, questions: readonly Question[]) {
  let fields = drafts.get(id);
  if (!fields) drafts.set(id, (fields = new Map(questions.map((question) => [question.id, { picked: signal<string[]>([]), custom: signal(""), other: signal(false) }]))));
  return fields;
}

/** A question's answer from its field; none while there is none yet. */
function answerOf(question: Question, { picked, custom, other }: Field): string | string[] | undefined {
  const typed = custom().trim();
  if (isFreeText(question)) return typed || undefined;
  const chosen = [...picked(), ...(other() && typed ? [typed] : [])];
  return question.multiSelect ? chosen : chosen[0];
}

const answersOf = (questions: readonly Question[], fields: Map<string, Field>): Answers =>
  Object.fromEntries(questions.flatMap((question) => {
    const field = fields.get(question.id);
    const answer = field && answerOf(question, field);
    return answer === undefined || answer.length === 0 ? [] : [[question.id, answer]];
  }));

/** A choice's mark: a circle (one answer) or a box (several), filled once chosen. */
const mark = "size-5 items-center justify-center border-(length:--hairline) border-input bg-field group-checked:border-primary group-checked:bg-primary";
const choiceRow = `group min-h-(--row) flex-row items-center gap-3 rounded-(--radius-control) px-2 py-1 ${hover("hover:bg-hover")} ${press.fill()} checked:bg-selected ${focusRing}`;

function Label(props: { option: { label: string; description?: string } }) {
  return (
    <View class="min-w-0 flex-1">
      <Text class={`${type.body} text-foreground`}>{props.option.label}</Text>
      <If when={props.option.description}>{(detail) => <Text class={`${type.meta} text-muted-foreground`}>{detail()}</Text>}</If>
    </View>
  );
}

/** The text an "other" answer or a free-text question takes. */
function Typed(props: { question: Question; field: Field; label: string; onSubmit: () => void; focus?: boolean }) {
  return (
    <Input
      value={props.field.custom()}
      onChange={({ value }) => props.field.custom.set(value)}
      onSubmit={props.onSubmit}
      accessibilityLabel={props.label}
      placeholder={isFreeText(props.question) ? "Your answer" : "Type your answer"}
      masked={props.question.secret}
      autoFocus={props.focus}
      autoCapitalize="none"
      autoCorrect={false}
      returnKeyType="done"
    />
  );
}

function Choices(props: { question: Question; field: Field; onSubmit: () => void }) {
  const question = props.question;
  const field = props.field;
  const toggle = (label: string) =>
    field.picked.update((now) => {
      if (now.includes(label)) return now.filter((each) => each !== label);
      return question.multiSelect ? [...now, label] : [label];
    });
  const preview = () => question.options.find((option) => field.picked().includes(option.label))?.preview;
  return (
    <View class="gap-1">
      <If
        when={question.multiSelect}
        else={
          <RadioGroup accessibilityLabel={question.question} class="gap-0.5">
            <Each of={question.options} key={(option) => option.label}>
              {(option) => (
                <Radio
                  checked={!field.other() && field.picked().includes(option().label)}
                  onChange={() => (field.picked.set([option().label]), field.other.set(false), feedback.selectionChanged())}
                  accessibilityLabel={option().label}
                  class={choiceRow}
                >
                  <View class={`${mark} rounded-full`}>
                    <View class="size-2 rounded-full bg-transparent group-checked:bg-primary-foreground" />
                  </View>
                  <Label option={option()} />
                </Radio>
              )}
            </Each>
            <If when={question.allowCustom}>
              <Radio
                checked={field.other()}
                onChange={() => (field.picked.set([]), field.other.set(true), feedback.selectionChanged())}
                accessibilityLabel="Other"
                class={choiceRow}
              >
                <View class={`${mark} rounded-full`}>
                  <View class="size-2 rounded-full bg-transparent group-checked:bg-primary-foreground" />
                </View>
                <Label option={{ label: "Other" }} />
              </Radio>
            </If>
          </RadioGroup>
        }
      >
        <View accessibilityLabel={question.question} role="group" class="gap-0.5">
          <Each of={question.options} key={(option) => option.label}>
            {(option) => (
              <Checkbox
                checked={field.picked().includes(option().label)}
                onChange={() => (toggle(option().label), feedback.selectionChanged())}
                accessibilityLabel={option().label}
                class={choiceRow}
                indicatorClass={`${mark} rounded-(--radius-control)`}
                indicator={<If when={field.picked().includes(option().label)}><Icon icon={icon.check} size={iconSize.mark} class="text-primary-foreground" /></If>}
              >
                <Label option={option()} />
              </Checkbox>
            )}
          </Each>
          <If when={question.allowCustom}>
            <Checkbox
              checked={field.other()}
              onChange={({ checked }) => (field.other.set(checked), feedback.selectionChanged())}
              accessibilityLabel="Other"
              class={choiceRow}
              indicatorClass={`${mark} rounded-(--radius-control)`}
              indicator={<If when={field.other()}><Icon icon={icon.check} size={iconSize.mark} class="text-primary-foreground" /></If>}
            >
              <Label option={{ label: "Other" }} />
            </Checkbox>
          </If>
        </View>
      </If>
      <If when={field.other()}>
        <View class="px-2 pb-1">
          <Typed question={question} field={field} label={`${question.header}: your own answer`} onSubmit={props.onSubmit} focus />
        </View>
      </If>
      <If when={preview()}>
        {(text) => (
          <View class="mx-2 rounded-(--radius-control) border-(length:--hairline) border-border bg-field p-2">
            <Text class={`${type.code} font-mono text-foreground`}>{text()}</Text>
          </View>
        )}
      </If>
    </View>
  );
}

/**
 * The request that waits for the user: its questions, then Skip and Send. Answers go through the session's host
 * (`ToolScope`). `docked`: in the dock over the composer (`composer/pending.tsx`), which draws the card and says who asks;
 * its questions scroll inside `cap` points so Skip and Send stay in reach in a short room.
 */
export function QuestionForm(props: { id: string; state: QuestionState; agent?: string; docked?: boolean; cap?: number }) {
  const scope = ToolScope();
  const questions = () => props.state.questions;
  const fields = fieldsOf(props.id, props.state.questions);
  const checked = () => checkAnswers(questions(), answersOf(questions(), fields));
  const busy = signal(false);
  const failure = signal<string>();
  const ready = () => "answers" in checked() && !busy();
  // The host decides: an answer it refuses stays here with its reason; one it takes turns this card into the record.
  const reply = (answer: QuestionReply) => {
    if (busy()) return;
    busy.set(true);
    failure.set(undefined);
    Promise.resolve(scope?.host.answerQuestion(scope.session, props.id, answer)).then(
      () => void drafts.delete(props.id),
      (error: unknown) => failure.set(messageOf(error)),
    ).finally(() => busy.set(false));
  };
  const send = () => {
    const now = checked();
    if ("answers" in now) reply({ answers: now.answers });
  };
  const order = inDialogOrder(["skip", "send"] as const);
  const asked = () => (
    <View class="gap-3">
      <Each of={questions()} key={(question) => question.id}>
        {(question) => {
          const field = fields.get(question().id);
          return (
            <View class="gap-1">
              <View class="gap-0.5 px-2">
                <Text class={`${type.meta} font-medium text-muted-foreground`}>{question().header}</Text>
                <Text class={`${type.body} text-foreground`}>{question().question}</Text>
              </View>
              <If when={field}>
                {(each) => (
                  <If
                    when={isFreeText(question())}
                    else={<Choices question={question()} field={each()} onSubmit={send} />}
                  >
                    <View class="px-2">
                      <Typed question={question()} field={each()} label={question().header} onSubmit={send} />
                    </View>
                  </If>
                )}
              </If>
            </View>
          );
        }}
      </Each>
    </View>
  );
  return (
    <View accessibilityLabel="Question" role="group" class={props.docked ? "gap-3" : `-mx-2 gap-3 rounded-(--radius) p-2 ${material("card").class}`}>
      <If when={props.agent && !props.docked}>{(name) => <Text class={`${type.meta} text-muted-foreground`}>{`${name()} asks`}</Text>}</If>
      <If when={props.docked} else={asked()}>
        <Scroll class="shrink" style={{ maxHeight: props.cap }}>{asked()}</Scroll>
      </If>
      <If when={failure()}>{(why) => <Text accessibilityLiveRegion="polite" class={`${type.meta} px-2 text-destructive`}>{why()}</Text>}</If>
      <Toolbar accessibilityLabel="Answer" class="flex-row flex-wrap justify-end gap-2">
        <Each of={order} key={(kind) => kind}>
          {(kind) => (
            <If
              when={kind() === "send"}
              else={<Button label="Skip" onPress={() => (reply({ cancelled: true }), feedback.approvalAnswered(false))} disabled={busy()} />}
            >
              <Button label="Send" variant="primary" disabled={!ready()} onPress={() => (send(), feedback.approvalAnswered(true))} />
            </If>
          )}
        </Each>
      </Toolbar>
    </View>
  );
}

/** What was asked and answered, read-only: a row that opens to each question and its answer; a skipped one says so. */
function Answered(props: { id: string; state: QuestionState; agent?: string }) {
  const scope = ToolScope();
  const choices = disclosure(scope);
  const answered = () => props.state.status === "answered";
  const secret = (question: Question) => question.secret === true;
  const open = () => choices.opened(props.id) ?? answered();
  const title = () => (props.state.questions.length === 1 ? props.state.questions[0].question : `${props.state.questions.length} questions`);
  return (
    <Row
      icon={icon.question}
      title={props.agent ? `${props.agent}: ${title()}` : title()}
      status={answered() ? "Answered" : "Skipped"}
      detail={answered() ? () => (
        <View class="gap-2">
          <Each of={props.state.questions} key={(question) => question.id}>
            {(question) => (
              <View class="gap-0.5">
                <Text class={`${type.meta} text-muted-foreground`}>{question().header}</Text>
                <Text class={`${type.body} text-foreground`}>
                  {secret(question()) ? "Hidden" : answerText(props.state.answers?.[question().id]) || "No answer"}
                </Text>
              </View>
            )}
          </Each>
        </View>
      ) : undefined}
      open={open()}
      onToggle={() => choices.choose(props.id, !open())}
    />
  );
}

/** An agent's question, wherever it stands: the card while it waits (where nothing else answers it), the record after.
 * A conversation's dock answers its pending ones (`answersBelow`); its row points there. */
export function QuestionCard(props: { id: string; state: QuestionState }) {
  const scope = ToolScope();
  return (
    <If when={props.state.status === "pending"} else={<Answered id={props.id} state={props.state} agent={props.state.agent} />}>
      <If when={scope?.answersBelow} else={<QuestionForm id={props.id} state={props.state} agent={props.state.agent} />}>
        <View class="gap-1">
          <Text class={`${type.meta} text-muted-foreground`}>{props.state.agent ? `${props.state.agent} asks` : "The agent asks"}</Text>
          <AnswerBelow what="Question" />
        </View>
      </If>
    </If>
  );
}
