// Images waiting to go with a prompt, per session or draft, in memory only (too large for Storage).
import { effect, type PickedImage, Picker, signal, untracked } from "nsh";
import { Camera } from "nsh-extra";
import { type Host, type ImageAttachment, imageLimits } from "../host";
import { notify } from "../ui/toast";
import { messageOf } from "../lib/errors";
import { cells, handheld } from "../lib/traits";

export type { ImageAttachment };

/** The longer side images are scaled down to: Claude's own limit before it scales them, and plenty for Codex. */
const maxDimension = 1568;
const quality = 0.85;

const pending = signal<Record<string, ImageAttachment[]>>({});
const key = (host: Host, session: string) => `${host.id}\n${session}`;

export const attachmentsOf = (host: Host, session: string): ImageAttachment[] => pending()[key(host, session)] ?? [];

/** The hosts images wait on, and the keys seen naming a session of theirs (not a draft): those whose session goes away
 * drop their images. */
const holders = signal<ReadonlyMap<string, Host>>(new Map());
const sessionKeys = new Set<string>();

export function setAttachments(host: Host, session: string, images: ImageAttachment[]) {
  const { [key(host, session)]: _, ...rest } = pending();
  pending.set(images.length ? { ...rest, [key(host, session)]: images.slice(0, imageLimits.count) } : rest);
  if (!images.length) sessionKeys.delete(key(host, session));
  else if (!untracked(holders).has(host.id)) holders.update((all) => new Map(all).set(host.id, host));
}

// A deleted session's images (their base64 in memory) go with it.
effect(() => {
  const gone = [...holders().values()].flatMap((host) => {
    const ids = new Set(host.sessions().map((session) => session.id));
    return Object.keys(pending()).filter((each) => {
      if (!each.startsWith(`${host.id}\n`)) return false;
      if (!ids.has(each.slice(host.id.length + 1))) return sessionKeys.delete(each);
      sessionKeys.add(each);
      return false;
    });
  });
  if (gone.length) pending.update((all) => Object.fromEntries(Object.entries(all).filter(([each]) => !gone.includes(each))));
});

/** Every platform but the terminal has a picker. */
export const canPickImages = !cells;

export const cameraAvailable = signal(false);
if (handheld) Camera.available().then(cameraAvailable.set, () => {});

/** Up to `room` images the user picks from the system's picker; none when they cancel. */
export async function pickImages(room: number): Promise<ImageAttachment[]> {
  if (room <= 0) return [];
  const picked = await Picker.pickImages({ multiple: room > 1, limit: room > 1 ? room : undefined, maxDimension, quality });
  return Promise.all(picked.slice(0, room).map(toAttachment));
}

export async function takePhoto(): Promise<ImageAttachment[]> {
  const photo = await Camera.takePhoto({ maxDimension, quality });
  return photo ? [await toAttachment(photo)] : [];
}

const toAttachment = ({ file }: PickedImage) => readImage(file);

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** An image's format from its first bytes: a pasted or dropped file's type, or a camera's, can be missing or wrong. */
function formatOf(bytes: Uint8Array) {
  const starts = (...signature: number[]) => signature.every((byte, at) => bytes[at] === byte);
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (ascii(bytes, 0, 4) === "GIF8") return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
  if (ascii(bytes, 4, 8) === "ftyp" && /^(heic|heix|hevc|heif|mif1|msf1|avif)$/.test(ascii(bytes, 8, 12))) return ascii(bytes, 8, 12) === "avif" ? "image/avif" : "image/heic";
  return undefined;
}

const formatNames: Record<string, string> = { "image/heic": "a HEIC photo", "image/avif": "an AVIF image" };

/** Why an image of `format` and `size` cannot go with a prompt (`imageLimits`), if it cannot. */
function refusal(name: string, format: string | undefined, size: number) {
  if (!format || !imageLimits.types.includes(format)) {
    const what = format && formatNames[format];
    return what ? `${name || "That file"} is ${what}: attach a JPEG, PNG, GIF or WebP image` : `${name || "That file"} isn't a JPEG, PNG, GIF or WebP image`;
  }
  if (size > imageLimits.bytes) return `${name || "That image"} is over 5 MB`;
  return undefined;
}

/** The file as an attachment of the format its bytes say; rejects with why it cannot go. */
async function readImage(file: File): Promise<ImageAttachment> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = formatOf(bytes);
  const refused = refusal(file.name, format, bytes.length);
  if (refused || !format) throw new Error(refused);
  return { mediaType: format, data: base64(bytes), name: file.name };
}

/**
 * Images pasted or dropped on a prompt that has `count` already: those `imageLimits` takes, as attachments to add.
 * What it refuses (another kind of file, one over 5 MB or `tooLarge` to be read, one past the count) an error toast says.
 */
export async function acceptImages(count: number, files: readonly File[], tooLarge: readonly { name: string; type: string; size: number }[] = []) {
  const read = await Promise.allSettled(files.map(readImage));
  const fitting = read.flatMap((each) => (each.status === "fulfilled" ? [each.value] : []));
  const refused = [...read.flatMap((each) => (each.status === "rejected" ? [messageOf(each.reason)] : [])), ...tooLarge.map((file) => `${file.name || "That image"} is over 5 MB`)];
  const room = Math.max(0, imageLimits.count - count);
  if (fitting.length > room) refused.push(`A prompt takes at most ${imageLimits.count} images`);
  if (refused.length) notify(refused.join(". "), { tone: "error" });
  return fitting.slice(0, room);
}

function base64(bytes: Uint8Array) {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

export const imageUrl = (image: ImageAttachment) => `data:${image.mediaType};base64,${image.data}`;
