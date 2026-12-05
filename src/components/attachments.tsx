// The composer's images: `AttachButton` adds them (the system's picker; on
// phones a menu also offers the camera), `AttachmentStrip` shows the ones
// waiting as thumbnails above the prompt, each with a button that removes it,
// and `MessageImages` shows those a sent prompt carried.
import { Image, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "nsh-icon";
import { Camera, ImagePlus, X } from "nsh-icon-lucide";
import { cameraAvailable, canPickImages, type ImageAttachment, imageUrl, pickImages, takePhoto } from "../attachments";
import { imageLimits } from "../host";
import type { AgentMessage } from "../host/messages";
import { IconButton } from "../ui/icon-button";
import { Menu, MenuTrigger } from "../ui/menu";
import { iconSize } from "../ui/scale";
import { notify } from "../ui/toast";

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
      <View class="flex-row flex-wrap gap-2 px-3 pt-3">
        <Each of={props.images}>
          {(image, index) => (
            <View class="size-14">
              <Image src={imageUrl(image())} accessibilityLabel={image().name ?? "Image"} class="size-14 rounded-(--radius-control) border border-border bg-muted" style={{ objectFit: "cover" }} />
              <Button
                accessibilityLabel={`Remove ${image().name ?? "image"}`}
                onPress={() => props.onRemove(index())}
                hitSlop={6}
                class="absolute -top-1.5 -right-1.5 size-5 items-center justify-center rounded-full border border-border bg-popover hover:bg-accent active:bg-selected"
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
