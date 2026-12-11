import { Clipboard, computed, effect, Image, Scroll, signal, Text, token, View } from "nsh";
import { Empty } from "../ui/empty";
import { Editor, type EditorRef, TextView } from "nsh/base";
import { isToolUIPart } from "ai";
import type { FileContent, Host } from "../host";
import { queries } from "../host/queries";
import { followLink, openExternally } from "../app/links";
import { folderOf, nameOf, normalize, resolvePath, shortPath } from "../lib/path";
import { display } from "../theme/preferences";
import { Button, IconButton } from "../ui/button";
import { notify } from "../ui/toast";
import type { AgentMessage } from "../host/messages";
import { messageOf } from "../lib/errors";
import { z } from "zod";
import { freezeWhileHidden } from "../lib/freeze";
import { definePanel, messagesIn, type Where } from "./kind";
import { type Memory, panelView } from "./view";
import { PanelBar, prose, Waiting } from "./parts";
import { showsWait, waitPhase } from "../ui/feedback";
import { Segmented } from "../ui/segmented";
import { changesOf } from "../conversation/file-changes";
import * as icon from "../ui/icon";

type FileData = { kind: "file"; path: string; line?: number };

const views = [
  { id: "preview", label: "Preview" },
  { id: "source", label: "Source" },
] as const;

const markdown = /\.(md|markdown|mdx|mdown)$/i;

function sizeLabel(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let size = bytes / 1024;
  let unit = 0;
  for (; size >= 1024 && unit < units.length - 1; unit++) size /= 1024;
  return `${size < 10 ? size.toFixed(1) : Math.round(size)} ${units[unit]}`;
}

/** `path` as header crumbs: from the workspace (or home folder) down. */
function crumbsOf(path: string, workspace: string, home: string) {
  const inside = (root: string) => root && (path === root || path.startsWith(`${root}/`));
  const [root, label] = inside(workspace) ? [workspace, nameOf(workspace)] : inside(home) ? [home, "~"] : ["", ""];
  const rest = path.slice(root.length).split("/").filter(Boolean);
  return root ? [label, ...rest] : rest;
}

function FilePanel(props: Where & { panel: FileData; viewKey?: string; shown?: () => boolean }) {
  // How it was looked at when last shown: scroll and selection (`Code`), Source or Preview here.
  const memory = panelView.of("file", props.viewKey);
  // Its own value so opening at another line does not read the file again.
  const path = computed(() => normalize(props.panel.path));
  const read = queries.file(() => [props.host, path()]);
  // Behind another tab it holds what it showed and wakes for nothing: the latest comes as it shows.
  const file = Object.assign(freezeWhileHidden(read, () => props.shown?.() ?? true), { error: read.error, refetch: read.refetch });
  const isMarkdown = () => markdown.test(path());
  // Markdown shows rendered unless source is on; a link naming a line turns it on.
  const source = signal(memory.get().source ?? false);
  effect(() => {
    if (props.panel.line) source.set(true);
  });
  effect(() => memory.set({ source: source() }));

  const crumbs = () => crumbsOf(path(), props.workspace, props.host.home);
  const copyPath = async () => {
    await Clipboard.writeText(path());
    notify("Path copied");
  };
  const failure = () => {
    const error = file.error();
    return error === undefined ? undefined : messageOf(error);
  };
  // Content and state: the file shows once read, and a placeholder that was drawn is held (`waits.hold`).
  const phase = waitPhase(() => !file() && !failure());
  const ready = () => (showsWait(phase()) ? undefined : file());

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
                <Text class="line-clamp-1 shrink text-xs text-muted-foreground last:font-medium last:text-foreground">{crumb()}</Text>
              </>
            )}
          </Each>
        </View>
        <If when={isMarkdown() && file()?.kind === "text"}>
          <Segmented label="View" options={views} value={source() ? "source" : "preview"} onChange={(id) => source.set(id === "source")} />
        </If>
        <IconButton kind="chip" icon={icon.copy} label="Copy path" onPress={() => void copyPath()} />
        <IconButton kind="chip" icon={icon.openExternal} label={props.host.connection ? `Copy path (the file is on ${props.host.name})` : "Open in default app"} onPress={() => void openExternally(props.host, path())} />
        <IconButton kind="chip" icon={icon.refresh} label="Reload" onPress={file.refetch} />
      </PanelBar>
      <If
        when={ready()}
        else={
          <If when={failure()} else={<Waiting phase={phase()} title="Opening…" slow={`Still reading it from ${props.host.name}…`} onRetry={file.refetch} />}>
            {(message) => (
              <Empty icon={icon.warning} title={`Couldn't open ${nameOf(path())}`} detail={message()}>
                <Button label="Try again" onPress={file.refetch} />
              </Empty>
            )}
          </If>
        }
      >
        {(content) => <Content content={content()} host={props.host} workspace={props.workspace} path={path()} source={source()} line={props.panel.line} memory={memory} />}
      </If>
    </View>
  );
}

function Content(props: { content: FileContent; host: Host; workspace: string; path: string; source: boolean; line?: number; memory: Memory<"file"> }) {
  const text = () => (props.content.kind === "text" ? props.content : undefined);
  const image = () => (props.content.kind === "image" ? props.content : undefined);
  const binary = () => (props.content.kind === "binary" ? props.content : undefined);
  const large = () => (props.content.kind === "too-large" ? props.content : undefined);
  return (
    <>
      <If when={text()}>
        {(text) => (
          <If when={!props.source && markdown.test(props.path)} else={<Code text={text().text} path={props.path} line={props.line} memory={props.memory} />}>
            <Scroll class="flex-1" contentClass="px-5 py-4">
              <TextView selectable markdown={text().text} classes={prose()} onLinkPress={({ url, modifiers }) => void followLink(props.host, props.workspace, url, { folder: folderOf(props.path), modifiers })} />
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
          <Empty icon={icon.fileUnknown} title="Binary file" detail={`${sizeLabel(binary().size)} · Koi shows text and images`}>
            <OpenOutside host={props.host} path={props.path} />
          </Empty>
        )}
      </If>
      <If when={large()}>
        {(large) => (
          <Empty icon={icon.fileUnknown} title="Too large to preview" detail={`${sizeLabel(large().size)} · Koi previews files up to ${sizeLabel(large().limit)}`}>
            <OpenOutside host={props.host} path={props.path} />
          </Empty>
        )}
      </If>
    </>
  );
}

const OpenOutside = (props: { host: Host; path: string }) => (
  <If when={!props.host.connection}>
    <Button label="Open in default app" icon={icon.openExternal} onPress={() => void openExternally(props.host, props.path)} />
  </If>
);

/** Read-only code, with `line` (from 1) scrolled to and marked; without one, scrolled and selected as it was last shown. */
function Code(props: { text: string; path: string; line?: number; memory: Memory<"file"> }) {
  const editor = signal<EditorRef>();
  // Read as it mounts: what the editor reports while it settles must not replace it before it is put back.
  const left = props.memory.get();
  // Once laid out, and again for another line.
  effect(() => {
    const ref = editor();
    const line = props.line;
    if (!ref) return;
    if (line) return void setTimeout(() => ref.revealPosition({ line: line - 1, column: 0 }, true), 0);
    // The selections first: they scroll to the primary one, which the scroll then replaces.
    setTimeout(() => {
      if (left.selections?.length) ref.setSelections(left.selections);
      if (left.scroll) ref.setScrollOffset(left.scroll);
    }, 0);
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
      onScroll={({ offset }) => props.memory.set({ scroll: offset })}
      onSelectionChange={({ selections }) => props.memory.set({ selections })}
      softWrap={display().wrapLines}
      fontSize={token("text-code")}
      accessibilityLabel={nameOf(props.path)}
      class="flex-1"
    />
  );
}

const recentLimit = 6;

/** Files the session's tools read or changed (`changed`), newest first. */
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
  icon: icon.file,
  id: (panel) => panel.path,
  title: (panel) => nameOf(normalize(panel.path)),
  data: z.object({ kind: z.literal("file"), path: z.string(), line: z.number().optional() }),
  Content: FilePanel,
  suggest: (where) => {
    const root = where.workspace.replace(/\/$/, "");
    return {
      title: "Recent files",
      rows: recentFiles(messagesIn(where), where.workspace).map((file) => {
        const folder = folderOf(file.path);
        return {
          id: file.path,
          icon: file.changed ? icon.fileEdit : icon.file,
          title: nameOf(file.path),
          detail: folder === root ? undefined : shortPath(folder, where.workspace),
          panel: { kind: "file", path: file.path },
        };
      }),
    };
  },
});
