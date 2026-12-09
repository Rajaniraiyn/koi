import { createMotion, Image, Scroll, signal, Text, untracked, type ViewStyle, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Button, Dialog } from "nsh/base";
import { Icon } from "../ui/glyph";
import { acceptFiles, cameraAvailable, canPickFiles, type Attachment, imageUrl, pickFiles, pickImages, takePhoto } from "./files";
import { attachmentLimits } from "../host";
import { inlineImage } from "../host/attachments";
import type { AgentMessage } from "../host/messages";
import { Menu, MenuTrigger, type MenuAction } from "../ui/menu";
import { hitSlop, iconSize } from "../ui/scale";
import { notify } from "../ui/toast";
import { messageOf } from "../lib/errors";
import { cells } from "../lib/traits";
import { IconButton, Tip } from "../ui/button";
import { focusRing, hover, press } from "../ui/states";
import { durations, shared, structuralMove } from "../ui/motion";
import { Reveal } from "../ui/reveal";
import * as icon from "../ui/icon";

type Add = (files: Attachment[]) => void;
type Source = "files" | "library" | "camera";
/** Each source's system picker, for at most `count` files. */
const pickers: Record<Source, (count: number) => Promise<Attachment[]>> = { files: pickFiles, library: pickImages, camera: () => takePhoto() };

/** Attachment sources use the system's file and photo pickers. */
export function AttachButton(props: { count: number; onAttach: Add; onActiveChange: (active: boolean) => void; disabled?: boolean }) {
  const room = () => attachmentLimits.count - props.count;
  const sources = (): MenuAction<Source>[] => [
    { id: "files", label: "Choose files…", icon: icon.file },
    { id: "library", label: "Photo library", icon: icon.addImage },
    ...(cameraAvailable() ? [{ id: "camera", label: "Take photo", icon: icon.camera } as const] : []),
  ];
  let picking = false;
  let menuOpen = false;
  const menuActive = (open: boolean) => {
    menuOpen = open;
    props.onActiveChange(open || picking);
  };
  const add = async (from: Source) => {
    if (picking) return;
    picking = true;
    const { onAttach, onActiveChange } = props;
    onActiveChange(true);
    try {
      const count = room();
      if (count <= 0) return notify(`A prompt takes at most ${attachmentLimits.count} attachments`, { tone: "error" });
      const files = await pickers[from](count);
      if (files.length) onAttach(files);
    } catch (error) {
      notify(messageOf(error), { tone: "error" });
    } finally {
      picking = false;
      onActiveChange(menuOpen);
    }
  };
  return (
    <If when={canPickFiles && !props.disabled}>
      <Menu
        items={sources()}
        onSelect={(source) => void add(source)}
        onOpen={() => menuActive(true)}
        onClose={() => menuActive(false)}
        refocus={false}
        placement="top"
        accessibilityLabel="Attach files"
        trigger={<MenuTrigger icon={icon.add} accessibilityLabel="Attach files" class="rounded-full" />}
      />
    </If>
  );
}

/** A thumbnail added while the strip is on screen comes in where it lands: from 90 % and clear, eased out over
 * `paced.state` (Emil Kowalski: never from nothing). One that was there when the strip was made is simply there. */
function Thumb(props: { arriving: boolean; children: JSX.Element }) {
  const motion = createMotion(props.arriving ? { enter: { duration: durations.state, easing: "easeOut", keyframes: { opacity: [0, 1], scale: [0.9, 1] } } } : {});
  return (
    <View class="size-14" style={motion.style}>
      {props.children}
    </View>
  );
}

/** A file's name past its clamped line, or an image's, which has none on its thumbnail: a press opens it (`Reveal`), where a hover only could. */
const Named = (props: { name: string; children: JSX.Element }) => (
  <Reveal label={props.name} class="shrink" trigger={props.children}>
    {() => <Text class="text-sm text-popover-foreground">{props.name}</Text>}
  </Reveal>
);

const FileLabel = (props: { name: string }) => (
  <Named name={props.name}>
    <View class="max-w-52 flex-row items-center gap-2 rounded-(--radius-control) border-(length:--hairline) border-border bg-muted px-3 py-2">
      <Icon icon={icon.file} size={iconSize.inline} class="text-muted-foreground" />
      <Text class="min-w-0 shrink line-clamp-1 text-sm text-foreground">{props.name}</Text>
    </View>
  </Named>
);

/** The pending files above the prompt's text. */
export function AttachmentStrip(props: { files: Attachment[]; onRemove: (index: number) => void }) {
  const there = new Set(untracked(() => props.files));
  return (
    <If when={props.files.length}>
      <View class="flex-row flex-wrap gap-2 px-4 pt-3">
        <Each of={props.files}>
          {(file, index) => (
            <View>
              <If when={inlineImage(file().mediaType)} else={<FileLabel name={file().name || "Attachment"} />}>
                <Thumb arriving={!there.has(untracked(file))}>
                  <Named name={file().name || "Image"}>
                    <Image src={imageUrl(file())} accessibilityLabel={file().name ?? "Image"} class="size-14 rounded-(--radius-control) border-(length:--hairline) border-border bg-muted" style={{ objectFit: "cover" }} />
                  </Named>
                </Thumb>
              </If>
              <Button
                accessibilityLabel={`Remove ${file().name ?? "attachment"}`}
                onPress={() => props.onRemove(index())}
                hitSlop={hitSlop()}
                tooltip={<Tip label="Remove attachment" />}
                class={`absolute -top-1.5 -right-1.5 size-5 items-center justify-center rounded-full border-(length:--hairline) border-border bg-popover ${hover("hover:bg-accent")} ${press.fill()} ${focusRing}`}
              >
                <Icon icon={icon.close} size={iconSize.mark} class="text-muted-foreground" />
              </Button>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}

/** An image to show full screen; opened from a thumbnail, `key` pairs the two ends (nsh's `sharedBounds`). */
export type Opened = { url: string; name: string; key?: string };
const pairOf = ({ key }: Opened) => (key === undefined ? undefined : shared(key));

/**
 * An image full screen over a scrim, pinched to zoom; a press on the scrim, Escape, back or the close button closes it.
 * It grows out of its thumbnail and goes back into it: the thumbnail leaves as the image comes in the same update and
 * returns as it goes, so nsh moves the one's bounds onto the other's (placed at once under reduced motion).
 */
export function ImageViewer(props: { image?: Opened; onClose: () => void }) {
  return (
    <Dialog
      open={props.image !== undefined}
      onOpenChange={({ open }) => !open && props.onClose()}
      presentation="fullScreen"
      animation="fade"
      backdropClass="bg-scrim"
      accessibilityLabel={props.image?.name ?? "Image"}
      class="flex-1"
    >
      <If when={props.image}>
        {(image) => (
          <Scroll maximumZoomScale={4} centerContent class="flex-1" contentClass="flex-1 items-center justify-center p-4">
            <Image src={image().url} accessibilityLabel={image().name} sharedBounds={pairOf(image())} sharedTransition={structuralMove} class="h-full w-full" style={{ objectFit: "contain" }} />
          </Scroll>
        )}
      </If>
      <View class="absolute top-0 right-0 pt-[env(safe-area-inset-top)] pr-2">
        <IconButton icon={icon.close} label="Close image" onPress={props.onClose} class="m-2" />
      </View>
    </Dialog>
  );
}

/** Files in a sent prompt. Inline images can be opened full screen. */
export function MessageAttachments(props: { message: AgentMessage }) {
  const files = () => props.message.parts.flatMap((part) => (part.type === "file" ? [part] : []));
  const shown = signal<Opened>();
  return (
    <If when={files().length}>
      <View class="flex-row flex-wrap justify-end gap-2">
        <Each of={files()}>
          {(file, index) => {
            const key = () => `image:${props.message.id}:${index()}`;
            return (
              <If when={inlineImage(file().mediaType)} else={<FileLabel name={file().filename || "Attachment"} />}>
                <Button
                  accessibilityLabel={`Open ${file().filename ?? "image"}`}
                  onPress={() => shown.set({ url: file().url, name: file().filename ?? "Image", key: key() })}
                  class={`size-24 rounded-(--radius) ${press.dim()} ${press.give} ${focusRing}`}
                >
                  {/* Out while the viewer shows it, so the two ends pair; the button keeps its place and the focus. */}
                  <If when={shown()?.key !== key()}>
                    <Image src={file().url} accessibilityLabel={file().filename ?? "Image"} sharedBounds={shared(key())} sharedTransition={structuralMove} class="size-24 rounded-(--radius) border-(length:--hairline) border-border bg-muted" style={{ objectFit: "cover" }} />
                  </If>
                </Button>
              </If>
            );
          }}
        </Each>
      </View>
      <ImageViewer image={shown()} onClose={() => shown.set(undefined)} />
    </If>
  );
}

const dropsFiles = !cells;

/** A pane files can be dropped on, for a prompt that has `count` already. */
export function AttachmentDrop(props: { count: number; onAttach: Add; class?: string; style?: ViewStyle; children: JSX.Element }) {
  const over = signal(false);
  if (!dropsFiles) return <View class={props.class} style={props.style}>{props.children}</View>;
  return (
    <View
      class={props.class}
      style={props.style}
      onFileDragEnter={() => over.set(true)}
      onFileDragLeave={() => over.set(false)}
      onFileDrop={async ({ files }) => {
        over.set(false);
        const read = files.flatMap((each) => (each.status === "read" && each.file ? [each.file] : []));
        const unread = files.filter((each) => each.status !== "read" || !each.file);
        const added = await acceptFiles(props.count, read, unread);
        if (added.length) props.onAttach(added);
      }}
    >
      {props.children}
      <If when={over()}>
        <View style={{ pointerEvents: "none" }} class="absolute inset-2 items-center justify-center gap-2 rounded-(--radius-pane) border-2 border-dashed border-ring bg-background/85">
          <Icon icon={icon.addImage} size={iconSize.control} class="text-muted-foreground" />
          <Text class="text-sm font-medium text-muted-foreground">Drop images to attach them</Text>
        </View>
      </If>
    </View>
  );
}
