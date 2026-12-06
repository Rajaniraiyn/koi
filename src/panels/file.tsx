// A file of the session's machine, beside the conversation, as T3 Code's file
// preview: code in nsh's read-only `Editor` (its syntax colors, line numbers,
// folding, search, selection), at the line a link named, which is marked;
// Markdown rendered (`TextView`), with its source a toggle away; an image. The
// host reads it, so a phone or another machine shows a desktop's file as that
// desktop does. Its header is the path from the workspace, with copying it,
// opening the file in the system's app (on its own machine) and reading it
// again. A binary file, one too large to show, a folder and a missing file
// each say so.
import { Clipboard, computed, effect, Image, resource, Scroll, signal, Text, token, View } from "nsh";
import { display, proseText } from "../settings";
import { Editor, type EditorRef, TextView, Toggle, ToggleGroup } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { Icon } from "nsh-icon";
import { Copy, ExternalLink, FileQuestion, RotateCw, TriangleAlert } from "nsh-icon-lucide";
import type { FileContent, Host } from "../host";
import { followLink, folderOf, nameOf, normalize, openExternally } from "../links";
import { Button } from "../ui/button";
import { focusRing } from "../ui/focus-ring";
import { IconButton } from "../ui/icon-button";
import { iconSize, small } from "../ui/scale";
import { Spinner } from "../ui/spinner";
import { notify } from "../ui/toast";
import type { Panel } from ".";

/** Markdown as replies show it: body at 14pt, code in quiet bordered boxes. */
const prose = () => ({
  root: `${proseText()} text-foreground`,
  heading1: "text-xl font-semibold",
  heading2: "text-lg font-semibold",
  heading3: "text-base font-semibold",
  code: "rounded-sm bg-muted px-1 font-mono text-xs",
  codeBlock: "overflow-hidden rounded-lg border border-border bg-card",
  codeBlockCode: "font-mono text-(length:--text-code) leading-normal",
});

const markdown = /\.(md|markdown|mdx|mdown)$/i;

/** A size as a person reads it: 812 B, 14 KB, 2.3 MB. */
export function sizeLabel(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let size = bytes / 1024;
  let unit = 0;
  for (; size >= 1024 && unit < units.length - 1; unit++) size /= 1024;
  return `${size < 10 ? size.toFixed(1) : Math.round(size)} ${units[unit]}`;
}

/** `path`'s folders and name from the workspace (or the home folder) down: where the file is, as the header shows it. */
export function crumbsOf(path: string, workspace: string, home: string) {
  const inside = (root: string) => root && (path === root || path.startsWith(`${root}/`));
  const [root, label] = inside(workspace) ? [workspace, nameOf(workspace)] : inside(home) ? [home, "~"] : ["", ""];
  const rest = path.slice(root.length).split("/").filter(Boolean);
  return root ? [label, ...rest] : rest;
}

/** A centered state of the panel: what it shows instead of the file, and what can be done. */
function State(props: { icon?: string; title: string; detail?: string; children?: JSX.Element }) {
  return (
    <View class="flex-1 items-center justify-center gap-2 p-6">
      <If when={props.icon}>{(icon) => <Icon icon={icon()} size={iconSize.base * 1.5} class="text-faint" />}</If>
      <Text class="text-center text-sm font-medium text-foreground">{props.title}</Text>
      <If when={props.detail}>{(detail) => <Text class="text-center text-xs text-muted-foreground">{detail()}</Text>}</If>
      {props.children}
    </View>
  );
}

export function FilePanel(props: { host: Host; session: string; panel: Extract<Panel, { kind: "file" }> }) {
  // A value of its own: the panel opened again at another line reads the file once.
  const path = computed(() => normalize(props.panel.path));
  const workspace = () => props.host.sessions().find((info) => info.id === props.session)?.workspace ?? props.host.home;
  const file = resource(path, (at) => props.host.readFile(at));
  const isMarkdown = () => markdown.test(path());
  /** Markdown shows rendered, or (`source`) as text: its source when a link names a line of it. */
  const source = signal(false);
  effect(() => {
    if (props.panel.line) source.set(true);
  });

  const crumbs = () => crumbsOf(path(), workspace(), props.host.home);
  const copyPath = async () => {
    await Clipboard.writeText(path());
    notify("Path copied");
  };
  const failure = () => {
    const error = file.error();
    return error === undefined ? undefined : error instanceof Error ? error.message : String(error);
  };

  return (
    <View class="flex-1 bg-background">
      <View class={`${small} flex-row items-center gap-1 border-b border-border pl-3 pr-1`}>
        <View accessibilityLabel={path()} class="flex-1 flex-row items-center gap-1 overflow-hidden">
          <Each of={crumbs()} key="index">
            {(crumb, index) => (
              <>
                <If when={index() > 0}>
                  <Text class="text-xs text-faint">/</Text>
                </If>
                <Text class={`line-clamp-1 shrink text-xs ${index() === crumbs().length - 1 ? "font-medium text-foreground" : "text-muted-foreground"}`}>{crumb()}</Text>
              </>
            )}
          </Each>
        </View>
        <If when={isMarkdown() && file()?.kind === "text"}>
          <ToggleGroup axis="horizontal" class="flex-row rounded-(--radius-control) bg-muted p-0.5">
            <Each of={[{ label: "Preview", value: false }, { label: "Source", value: true }]} key={(option) => option.label}>
              {(option) => (
                <Toggle
                  pressed={source() === option().value}
                  onChange={() => source.set(option().value)}
                  class={`group rounded-(--radius-control) px-2 py-0.5 aria-pressed:bg-background ${focusRing}`}
                >
                  <Text class="text-xs text-muted-foreground group-aria-pressed:text-foreground">{option().label}</Text>
                </Toggle>
              )}
            </Each>
          </ToggleGroup>
        </If>
        <IconButton small icon={Copy} label="Copy path" onPress={() => void copyPath()} />
        <IconButton small icon={ExternalLink} label={props.host.connection ? `Copy path (the file is on ${props.host.name})` : "Open in default app"} onPress={() => void openExternally(props.host, path())} />
        <IconButton small icon={RotateCw} label="Reload" onPress={file.refetch} />
      </View>
      <If
        when={file()}
        else={
          <If when={failure()} else={<State title="Opening…"><Spinner label="Opening" /></State>}>
            {(message) => (
              <State icon={TriangleAlert} title={`Couldn't open ${nameOf(path())}`} detail={message()}>
                <Button label="Try again" onPress={file.refetch} />
              </State>
            )}
          </If>
        }
      >
        {(content) => <Content content={content()} host={props.host} session={props.session} path={path()} source={source()} line={props.panel.line} />}
      </If>
    </View>
  );
}

/** The file as it reads: text, Markdown, an image, or why it shows none. */
function Content(props: { content: FileContent; host: Host; session: string; path: string; source: boolean; line?: number }) {
  const text = () => (props.content.kind === "text" ? props.content : undefined);
  const image = () => (props.content.kind === "image" ? props.content : undefined);
  const binary = () => (props.content.kind === "binary" ? props.content : undefined);
  const large = () => (props.content.kind === "too-large" ? props.content : undefined);
  return (
    <>
      <If when={text()}>
        {(text) => (
          <If when={!props.source && markdown.test(props.path)} else={<Code text={text().text} path={props.path} line={props.line} />}>
            <Scroll class="flex-1" contentClass="px-5 py-4">
              <TextView selectable markdown={text().text} classes={prose()} onLinkPress={({ url }) => void followLink(props.host, props.session, url, folderOf(props.path))} />
            </Scroll>
          </If>
        )}
      </If>
      <If when={image()}>
        {(image) => (
          <View class="flex-1 items-center justify-center bg-muted p-4">
            <Image src={`data:${image().mediaType};base64,${image().data}`} accessibilityLabel={nameOf(props.path)} class="size-full" style={{ objectFit: "contain" }} />
          </View>
        )}
      </If>
      <If when={binary()}>
        {(binary) => (
          <State icon={FileQuestion} title="Binary file" detail={`${sizeLabel(binary().size)} · Koi shows text and images`}>
            <OpenOutside host={props.host} path={props.path} />
          </State>
        )}
      </If>
      <If when={large()}>
        {(large) => (
          <State icon={FileQuestion} title="Too large to preview" detail={`${sizeLabel(large().size)} · Koi previews files up to ${sizeLabel(large().limit)}`}>
            <OpenOutside host={props.host} path={props.path} />
          </State>
        )}
      </If>
    </>
  );
}

const OpenOutside = (props: { host: Host; path: string }) => (
  <If when={!props.host.connection}>
    <Button label="Open in default app" icon={ExternalLink} onPress={() => void openExternally(props.host, props.path)} />
  </If>
);

/** Code, read-only, in the language its name says, scrolled to `line` (from 1), which is marked. */
function Code(props: { text: string; path: string; line?: number }) {
  const editor = signal<EditorRef>();
  // Once laid out, and again for another line.
  effect(() => {
    const ref = editor();
    const line = props.line;
    if (ref && line) setTimeout(() => ref.revealPosition({ line: line - 1, column: 0 }, true), 0);
  });
  const marked = () => (props.line ? [{ range: { start: { line: props.line - 1, column: 0 }, end: { line: props.line - 1, column: 0 } }, lineClass: "bg-selected" }] : []);
  return (
    <Editor
      ref={(ref) => editor.set(ref)}
      value={props.text}
      language={nameOf(props.path)}
      readOnly
      activeLine={false}
      scrollBeyondLastLine={false}
      decorations={marked()}
      softWrap={display().wrapLines}
      fontSize={token("text-code")}
      accessibilityLabel={nameOf(props.path)}
      class="flex-1"
    />
  );
}
