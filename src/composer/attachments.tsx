import { createMotion, Image, Scroll, signal, Text, untracked, type ViewStyle, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Button, Dialog } from "nsh/base";
import { Icon } from "../ui/glyph";
import { Camera, ImagePlus, Plus, X } from "nsh-icon-lucide";
import { acceptImages, cameraAvailable, canPickImages, type ImageAttachment, imageUrl, pickImages, takePhoto } from "./images";
import { imageLimits } from "../host";
import type { AgentMessage } from "../host/messages";
import { Menu, MenuTrigger } from "../ui/menu";
import { hitSlop, iconSize } from "../ui/scale";
import { notify } from "../ui/toast";
import { messageOf } from "../lib/errors";
import { cells } from "../lib/traits";
import { IconButton, Tip } from "../ui/button";
import { focusRing, hover, press } from "../ui/states";
import { durations } from "../ui/motion";

type Add = (images: ImageAttachment[]) => void;

/** Adds images to a prompt that has `count` already; nothing where no picker shows (a terminal). */
export function AttachButton(props: { count: number; onAttach: Add; disabled?: boolean }) {
  const room = () => imageLimits.count - props.count;
  const add = async (from: "library" | "camera") => {
    if (room() <= 0) return notify(`A prompt takes at most ${imageLimits.count} images`, { tone: "error" });
    try {
      const images = from === "camera" ? await takePhoto() : await pickImages(room());
      if (images.length) props.onAttach(images);
    } catch (error) {
      notify(messageOf(error), { tone: "error" });
    }
  };
  return (
    <If when={canPickImages && !props.disabled}>
      <If when={cameraAvailable()} else={<IconButton icon={Plus} label="Attach images" onPress={() => add("library")} class="rounded-full" />}>
        <Menu
          items={[
            { id: "library", label: "Photo library", icon: ImagePlus },
            { id: "camera", label: "Take photo", icon: Camera },
          ]}
          onSelect={add}
          placement="top"
          accessibilityLabel="Attach images"
          trigger={<MenuTrigger icon={Plus} accessibilityLabel="Attach images" class="rounded-full" />}
        />
      </If>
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

/** The prompt's images over its text. The composer glides its height as they come and go (`motion.glide`). */
export function AttachmentStrip(props: { images: ImageAttachment[]; onRemove: (index: number) => void }) {
  const there = new Set(untracked(() => props.images));
  return (
    <If when={props.images.length}>
      <View class="flex-row flex-wrap gap-2 px-4 pt-3">
        <Each of={props.images}>
          {(image, index) => (
            <Thumb arriving={!there.has(untracked(image))}>
              <Image src={imageUrl(image())} accessibilityLabel={image().name ?? "Image"} class="size-14 rounded-(--radius-control) border-(length:--hairline) border-border bg-muted" style={{ objectFit: "cover" }} />
              <Button
                accessibilityLabel={`Remove ${image().name ?? "image"}`}
                onPress={() => props.onRemove(index())}
                hitSlop={hitSlop()}
                tooltip={<Tip label="Remove image" detail={image().name} />}
                class={`absolute -top-1.5 -right-1.5 size-5 items-center justify-center rounded-full border-(length:--hairline) border-border bg-popover ${hover("hover:bg-accent")} ${press.fill()} ${focusRing}`}
              >
                <Icon icon={X} size={iconSize.mark} class="text-muted-foreground" />
              </Button>
            </Thumb>
          )}
        </Each>
      </View>
    </If>
  );
}

/** An image full screen over a scrim, pinched to zoom; a press on the scrim, Escape, back or the close button closes it. */
function ImageViewer(props: { image?: { url: string; name: string }; onClose: () => void }) {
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
            <Image src={image().url} accessibilityLabel={image().name} class="h-full w-full" style={{ objectFit: "contain" }} />
          </Scroll>
        )}
      </If>
      <View class="absolute top-0 right-0 pt-[env(safe-area-inset-top)] pr-2">
        <IconButton icon={X} label="Close image" onPress={props.onClose} class="m-2" />
      </View>
    </Dialog>
  );
}

/** A sent message's images; a press opens one full screen. */
export function MessageImages(props: { message: AgentMessage }) {
  const images = () => props.message.parts.flatMap((part) => (part.type === "file" && part.mediaType.startsWith("image/") ? [part] : []));
  const shown = signal<{ url: string; name: string }>();
  return (
    <If when={images().length}>
      <View class="flex-row flex-wrap justify-end gap-2">
        <Each of={images()}>
          {(image) => (
            <Button
              accessibilityLabel={`Open ${image().filename ?? "image"}`}
              onPress={() => shown.set({ url: image().url, name: image().filename ?? "Image" })}
              class={`rounded-(--radius) ${press.dim()} ${press.give} ${focusRing}`}
            >
              <Image src={image().url} accessibilityLabel={image().filename ?? "Image"} class="size-24 rounded-(--radius) border-(length:--hairline) border-border bg-muted" style={{ objectFit: "cover" }} />
            </Button>
          )}
        </Each>
      </View>
      <ImageViewer image={shown()} onClose={() => shown.set(undefined)} />
    </If>
  );
}

const dropsFiles = !cells;

/** A pane images can be dropped on, for a prompt that has `count` already; what `imageLimits` refuses gets a toast. */
export function ImageDrop(props: { count: number; onAttach: Add; class?: string; style?: ViewStyle; children: JSX.Element }) {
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
        const added = await acceptImages(props.count, read, unread);
        if (added.length) props.onAttach(added);
      }}
    >
      {props.children}
      <If when={over()}>
        <View style={{ pointerEvents: "none" }} class="absolute inset-2 items-center justify-center gap-2 rounded-(--radius-pane) border-2 border-dashed border-ring bg-background/85">
          <Icon icon={ImagePlus} size={iconSize.control} class="text-muted-foreground" />
          <Text class="text-sm font-medium text-muted-foreground">Drop images to attach them</Text>
        </View>
      </If>
    </View>
  );
}
