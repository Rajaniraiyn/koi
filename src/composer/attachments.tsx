// The composer's images: `AttachButton` adds them (the system's picker; on
// phones a menu also offers the camera), `AttachmentStrip` shows the ones
// waiting as thumbnails above the prompt, each with a button that removes it,
// and `MessageImages` shows those a sent prompt carried. `ImageDrop` takes
// images dropped on a session's pane (desktops and the web), as noop's window.
import { Image, platform, signal, Text, type ViewStyle, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Button } from "nsh/base";
import { Icon } from "nsh-icon";
import { Camera, ImagePlus, X } from "nsh-icon-lucide";
import { acceptImages, cameraAvailable, canPickImages, type ImageAttachment, imageUrl, pickImages, takePhoto } from "./images";
import { imageLimits } from "../host";
import type { AgentMessage } from "../host/messages";
import { IconButton, Tip } from "../ui/icon-button";
import { focusRing } from "../ui/focus-ring";
import { Menu, MenuTrigger } from "../ui/menu";
import { iconSize } from "../ui/scale";
import { notify } from "../ui/toast";
import { touch } from "../lib/platform";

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
      notify(error instanceof Error ? error.message : String(error), { tone: "error" });
    }
  };
  return (
    <If when={canPickImages && !props.disabled}>
      <If when={cameraAvailable()} else={<IconButton icon={ImagePlus} label="Attach images" onPress={() => add("library")} />}>
        <Menu
          items={[
            { id: "library", label: "Photo library", icon: ImagePlus },
            { id: "camera", label: "Take photo", icon: Camera },
          ]}
          onSelect={add}
          placement="top"
          accessibilityLabel="Attach images"
          trigger={<MenuTrigger icon={ImagePlus} accessibilityLabel="Attach images" />}
        />
      </If>
    </If>
  );
}

/** The images waiting to be sent, each removable. */
export function AttachmentStrip(props: { images: ImageAttachment[]; onRemove: (index: number) => void }) {
  return (
    <If when={props.images.length}>
      {/* In line with the prompt's text under them. */}
      <View class="flex-row flex-wrap gap-2 px-4 pt-3">
        <Each of={props.images}>
          {(image, index) => (
            <View class="size-14">
              <Image src={imageUrl(image())} accessibilityLabel={image().name ?? "Image"} class="size-14 rounded-(--radius-control) border border-border bg-muted" style={{ objectFit: "cover" }} />
              <Button
                accessibilityLabel={`Remove ${image().name ?? "image"}`}
                onPress={() => props.onRemove(index())}
                hitSlop={touch ? 12 : 6}
                tooltip={<Tip label="Remove image" detail={image().name} />}
                class={`absolute -top-1.5 -right-1.5 size-5 items-center justify-center rounded-full border border-border bg-popover hover:bg-accent active:bg-selected ${focusRing}`}
              >
                <Icon icon={X} size={iconSize.tiny} class="text-muted-foreground" />
              </Button>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}

/** The images a sent prompt carried (its `file` parts), as thumbnails. */
export function MessageImages(props: { message: AgentMessage }) {
  const images = () => props.message.parts.flatMap((part) => (part.type === "file" && part.mediaType.startsWith("image/") ? [part] : []));
  return (
    <If when={images().length}>
      <View class="flex-row flex-wrap justify-end gap-2">
        <Each of={images()}>
          {(image) => <Image src={image().url} accessibilityLabel={image().filename ?? "Image"} class="size-24 rounded-(--radius) border border-border bg-muted" style={{ objectFit: "cover" }} />}
        </Each>
      </View>
    </If>
  );
}

/** Where files can be dropped on a view: desktops and the web, not touch screens or a terminal. */
const dropsFiles = !touch && platform.idiom !== "terminal";

/**
 * A pane images can be dropped on, for a prompt that has `count` already: while files are dragged over it a quiet
 * overlay says what a drop does; dropped, the images `imageLimits` takes are attached and the rest refused in a toast.
 */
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
          <Icon icon={ImagePlus} size={iconSize.base} class="text-muted-foreground" />
          <Text class="text-sm font-medium text-muted-foreground">Drop images to attach them</Text>
        </View>
      </If>
    </View>
  );
}
