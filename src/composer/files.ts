// Files waiting to go with a prompt, per session or draft, in memory.
import { effect, type PickedImage, Picker, signal, untracked } from "nsh";
import { Camera } from "nsh-extra";
import { type Host, type Attachment, attachmentLimits } from "../host";
import { attachmentType, inlineImage } from "../host/attachments";
import { notify } from "../ui/toast";
import { messageOf } from "../lib/errors";
import { cells, handheld } from "../lib/traits";

export type { Attachment };

/** The longer side images are scaled down to: Claude's own limit before it scales them, and plenty for Codex. */
const maxDimension = 1568;
const quality = 0.85;

const pending = signal<Record<string, Attachment[]>>({});
const key = (host: Host, session: string) => `${host.id}\n${session}`;

export const attachmentsOf = (host: Host, session: string): Attachment[] => pending()[key(host, session)] ?? [];

/** The hosts images wait on, and the keys seen naming a session of theirs (not a draft): those whose session goes away
 * drop their images. */
const holders = signal<ReadonlyMap<string, Host>>(new Map());
const sessionKeys = new Set<string>();

export function setAttachments(host: Host, session: string, files: Attachment[]) {
  const { [key(host, session)]: _, ...rest } = pending();
  pending.set(files.length ? { ...rest, [key(host, session)]: files.slice(0, attachmentLimits.count) } : rest);
  if (!files.length) sessionKeys.delete(key(host, session));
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
export const canPickFiles = !cells;

export const cameraAvailable = signal(false);
if (handheld) Camera.available().then(cameraAvailable.set, () => {});

/** Up to `room` images the user picks from the system's picker; none when they cancel. */
export async function pickImages(room: number): Promise<Attachment[]> {
  if (room <= 0) return [];
  const picked = await Picker.pickImages({ multiple: room > 1, limit: room > 1 ? room : undefined, maxDimension, quality });
  return Promise.all(picked.slice(0, room).map(toAttachment));
}

export async function takePhoto(): Promise<Attachment[]> {
  const photo = await Camera.takePhoto({ maxDimension, quality });
  return photo ? [await toAttachment(photo)] : [];
}

export async function pickFiles(room: number): Promise<Attachment[]> {
  const selected = await Picker.pickFiles({ multiple: room > 1, limit: room > 1 ? room : undefined, maxSize: attachmentLimits.bytes });
  return acceptFiles(
    attachmentLimits.count - room,
    selected.flatMap(({ file }) => file ? [file] : []),
    selected.filter(({ status }) => status === "tooLarge"),
  );
}

const toAttachment = ({ file }: PickedImage) => readAttachment(file);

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

async function readAttachment(file: File): Promise<Attachment> {
  if (file.size > attachmentLimits.bytes) throw new Error(`${file.name || "That file"} is over 5 MB`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const declared = attachmentType(file.type);
  const mediaType = formatOf(bytes) ?? (inlineImage(declared) ? "application/octet-stream" : declared);
  return { mediaType, data: base64(bytes), name: file.name };
}

/** Apply the same limits to files from the picker, clipboard and drop target. */
export async function acceptFiles(count: number, files: readonly File[], tooLarge: readonly { name: string; type: string; size: number }[] = []) {
  const room = Math.max(0, attachmentLimits.count - count);
  const accepted: Attachment[] = [];
  const refused = tooLarge.map((file) => `${file.name || "That file"} is over 5 MB`);
  for (const file of files) {
    if (accepted.length === room) {
      refused.push(`A prompt takes at most ${attachmentLimits.count} attachments`);
      break;
    }
    try {
      accepted.push(await readAttachment(file));
    } catch (error) {
      refused.push(messageOf(error));
    }
  }
  if (refused.length) notify(refused.join(". "), { tone: "error" });
  return accepted;
}

function base64(bytes: Uint8Array) {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

export const imageUrl = (image: Attachment) => `data:${image.mediaType};base64,${image.data}`;
