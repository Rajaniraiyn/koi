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
import { Editor, type EditorRef, TextView } from "nsh/base";
import { isToolUIPart } from "ai";
import { Copy, ExternalLink, FilePen, FileQuestion, FileText, RotateCw, TriangleAlert } from "nsh-icon-lucide";
import type { FileContent, Host } from "../host";
import { followLink, folderOf, nameOf, normalize, openExternally } from "../app/links";
import { display } from "../settings/preferences";
import { Button } from "../ui/button";
import { IconButton } from "../ui/icon-button";
import { Spinner } from "../ui/spinner";
import { notify } from "../ui/toast";
import { changesOf, resolvePath, shortPath } from "../conversation/tool";
import type { AgentMessage } from "../host/messages";
import { messageOf } from "../lib/errors";
import { definePanel, messagesIn, type Where } from "./kind";
import { PanelBar, prose, Segmented, State } from "./parts";

/** A file of the workspace's machine, at `line` when given: text, Markdown, an image. */
export type FileData = { kind: "file"; path: string; line?: number };

const views = [
  { label: "Preview", value: false },
  { label: "Source", value: true },
];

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

export function FilePanel(props: Where & { panel: FileData }) {
  // A value of its own: the panel opened again at another line reads the file once.
  const path = computed(() => normalize(props.panel.path));
  const file = resource(path, (at) => props.host.readFile(at));
  const isMarkdown = () => markdown.test(path());
  /** Markdown shows rendered, or (`source`) as text: its source when a link names a line of it. */
  const source = signal(false);
  effect(() => {
    if (props.panel.line) source.set(true);
  });

  const crumbs = () => crumbsOf(path(), props.workspace, props.host.home);
  const copyPath = async () => {
    await Clipboard.writeText(path());
    notify("Path copied");
  };
  const failure = () => {
    const error = file.error();
    return error === undefined ? undefined : messageOf(error);
  };

  return (
    <View class="flex-1 bg-background">
      <PanelBar class="gap-1">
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
          <Segmented options={views} value={source()} onChange={source.set} />
        </If>
        <IconButton small icon={Copy} label="Copy path" onPress={() => void copyPath()} />
        <IconButton small icon={ExternalLink} label={props.host.connection ? `Copy path (the file is on ${props.host.name})` : "Open in default app"} onPress={() => void openExternally(props.host, path())} />
        <IconButton small icon={RotateCw} label="Reload" onPress={file.refetch} />
      </PanelBar>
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
        {(content) => <Content content={content()} host={props.host} workspace={props.workspace} path={path()} source={source()} line={props.panel.line} />}
      </If>
    </View>
  );
}

/** The file as it reads: text, Markdown, an image, or why it shows none. */
function Content(props: { content: FileContent; host: Host; workspace: string; path: string; source: boolean; line?: number }) {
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
              <TextView selectable markdown={text().text} classes={prose()} onLinkPress={({ url }) => void followLink(props.host, props.workspace, url, folderOf(props.path))} />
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

/** How many recently touched files the launcher lists. */
const recentLimit = 6;

/** The files the session's tools touched, newest first: what they read and what they changed (`changed`). */
export function recentFiles(messages: AgentMessage[], workspace: string, limit = recentLimit) {
  const files = new Map<string, boolean>();
  for (const message of [...messages].reverse()) {
    for (const part of [...message.parts].reverse()) {
      const changed = isToolUIPart(part) ? changesOf(part).map((change) => change.path) : [];
      const read = part.type === "tool-read" && part.input?.file_path ? [part.input.file_path] : [];
      for (const [path, edited] of [...changed.map((each) => [each, true] as const), ...read.map((each) => [each, false] as const)]) {
        if (!path) continue;
        const full = resolvePath(path, workspace);
        files.set(full, (files.get(full) ?? false) || edited);
        if (files.size >= limit) return [...files].map(([path, edited]) => ({ path, changed: edited }));
      }
    }
  }
  return [...files].map(([path, edited]) => ({ path, changed: edited }));
}

export const filePanel = definePanel<FileData>({
  kind: "file",
  name: "File",
  icon: FileText,
  id: (panel) => panel.path,
  title: (panel) => nameOf(normalize(panel.path)),
  Content: FilePanel,
  suggest: (where) => {
    const root = where.workspace.replace(/\/$/, "");
    return {
      title: "Recent files",
      rows: recentFiles(messagesIn(where), where.workspace).map((file) => {
        // Its folder as the row says it: from the workspace, none for the workspace's own.
        const folder = folderOf(file.path);
        return {
          id: file.path,
          icon: file.changed ? FilePen : FileText,
          title: nameOf(file.path),
          detail: folder === root ? undefined : shortPath(folder, where.workspace),
          panel: { kind: "file", path: file.path },
        };
      }),
    };
  },
});
