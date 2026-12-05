// Images a prompt carries, waiting to be sent: per session (or draft), on this
// device, in memory only (they are too large for Storage, and a photo picked
// is quick to pick again). They come from the system's photo picker (the open
// dialog on the desktops, the photo library on phones, a file input on the
// web) or, on phones, the camera, scaled down natively to what the agents read
// at full detail, and travel to the host as base64 with the prompt.
import { type PickedImage, Picker, platform, signal } from "nsh";
import { Camera } from "nsh-extra";
import { type Host, type ImageAttachment, imageLimits } from "./host";
import { notify } from "./ui/toast";

export type { ImageAttachment };

/** The longer side images are scaled down to: Claude's own limit before it scales them, and plenty for Codex. */
const maxDimension = 1568;
const quality = 0.85;

const pending = signal<Record<string, ImageAttachment[]>>({});
const key = (host: Host, session: string) => `${host.name}\n${session}`;

/** The images waiting to go with `session`'s next prompt. */
export const attachmentsOf = (host: Host, session: string): ImageAttachment[] => pending()[key(host, session)] ?? [];

export function setAttachments(host: Host, session: string, images: ImageAttachment[]) {
  const { [key(host, session)]: _, ...rest } = pending();
  pending.set(images.length ? { ...rest, [key(host, session)]: images.slice(0, imageLimits.count) } : rest);
}

/** The images waiting for `session`, which are sent now: they leave the composer. */
export function takeAttachments(host: Host, session: string) {
  const images = attachmentsOf(host, session);
  setAttachments(host, session, []);
  return images;
}

/** Whether images can be picked here: every platform but the terminal, which has no picker to show. */
export const canPickImages = platform.idiom !== "terminal";

/** Whether the camera takes photos here (iOS and Android devices with one), asked once. */
export const cameraAvailable = signal(false);
if (!platform.desktop) Camera.available().then(cameraAvailable.set, () => {});

/** Up to `room` images the user picks from the system's picker; none when they cancel. */
export async function pickImages(room: number): Promise<ImageAttachment[]> {
  if (room <= 0) return [];
  const picked = await Picker.pickImages({ multiple: room > 1, limit: room > 1 ? room : undefined, maxDimension, quality });
  return Promise.all(picked.slice(0, room).map(toAttachment));
}

/** A photo the user takes with the camera; none when they cancel. */
export async function takePhoto(): Promise<ImageAttachment[]> {
  const photo = await Camera.takePhoto({ maxDimension, quality });
  return photo ? [await toAttachment(photo)] : [];
}

const toAttachment = ({ file }: PickedImage) => fileAttachment(file);

async function fileAttachment(file: File): Promise<ImageAttachment> {
  return { mediaType: file.type, data: base64(new Uint8Array(await file.arrayBuffer())), name: file.name };
}

/** Why `file` cannot go with a prompt (`imageLimits`), if it cannot. */
function refusal(file: { name: string; type: string; size: number }) {
  if (!imageLimits.types.includes(file.type)) return `${file.name || "That file"} isn't a JPEG, PNG, GIF or WebP image`;
  if (file.size > imageLimits.bytes) return `${file.name || "That image"} is over 5 MB`;
  return undefined;
}

/**
 * Images pasted or dropped on a prompt that has `count` already: those `imageLimits` takes, as attachments to add.
 * What it refuses (another kind of file, one over 5 MB or `tooLarge` to be read, one past the count) an error toast says.
 */
export async function acceptImages(count: number, files: readonly File[], tooLarge: readonly { name: string; type: string; size: number }[] = []) {
  const refused = [...files.flatMap((file) => refusal(file) ?? []), ...tooLarge.map((file) => refusal(file) ?? `${file.name || "That image"} is over 5 MB`)];
  const fitting = files.filter((file) => !refusal(file));
  const room = Math.max(0, imageLimits.count - count);
  if (fitting.length > room) refused.push(`A prompt takes at most ${imageLimits.count} images`);
  if (refused.length) notify(refused.join(". "), { tone: "error" });
  return Promise.all(fitting.slice(0, room).map(fileAttachment));
}

function base64(bytes: Uint8Array) {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/** An image as a URL an `Image` shows. */
export const imageUrl = (image: ImageAttachment) => `data:${image.mediaType};base64,${image.data}`;
